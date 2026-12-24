-- 1만 이하 신규 불확실 수동 표시 (low_amount_flag)
-- 여러 번 실행해도 안전한 추가(additive) 마이그레이션. 기존 보고는 모두 false로 시작한다.
-- stability-upgrade.sql이 적용된 DB에서 Supabase SQL Editor에 그대로 붙여 넣고 Run 한 번.

begin;

alter table public.reports
  add column if not exists low_amount_flag boolean not null default false;

create or replace function public.report_app_json(r public.reports) returns jsonb
language sql immutable set search_path = public as $$
  select jsonb_build_object('id',r.id,'createdAt',r.created_at,'updatedAt',r.updated_at,
    'date',r.report_date,'owner',r.owner,'client',r.client,'clientCode',coalesce(r.client_code,''),
    'branchName',coalesce(r.branch_name,''),'type',r.type,'product',r.product,'amount',r.amount,
    'collectionYear',r.collection_year,'collectionMonth',r.collection_month,
    'prescriptionDone',r.prescription_done,'successCase',coalesce(r.success_case,''),
    'lowAmountFlag',coalesce(r.low_amount_flag,false));
$$;

create or replace function public.mutate_report_safe(p_action text, p_report jsonb, p_expected_updated_at bigint, p_operation_id text, p_actor text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prior public.reports; updated public.reports; receipt public.mutation_receipts;
  request_value jsonb := jsonb_build_object('kind','report','action',p_action,'report',p_report,'expected',p_expected_updated_at,'actor',p_actor);
  result_value jsonb; report_id text := p_report->>'id';
begin
  if coalesce(report_id,'') = '' or coalesce(p_operation_id,'') = '' or p_action not in ('create','update','delete') then raise exception 'invalid_request'; end if;
  perform pg_advisory_xact_lock(hashtextextended('operation:' || p_operation_id,0));
  select * into receipt from public.mutation_receipts where operation_id = p_operation_id;
  if found then
    if receipt.request <> request_value then raise exception 'operation_conflict'; end if;
    return receipt.result;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('report:' || report_id,0));
  select * into prior from public.reports where id = report_id for update;
  if p_action = 'create' and found then raise exception 'report_conflict'; end if;
  if p_action <> 'create' then
    if prior.id is null then raise exception 'report_not_found'; end if;
    if p_expected_updated_at is null or p_expected_updated_at <> prior.updated_at then raise exception 'report_conflict'; end if;
  end if;
  perform set_config('app.report_actor',coalesce(p_actor,''),true);
  if p_action = 'delete' then
    delete from public.reports where id = report_id;
    result_value := jsonb_build_object('ok',true);
  else
    select * into updated from jsonb_populate_record(prior,p_report);
    if p_action = 'create' then
      updated.prescription_done := coalesce(updated.prescription_done,false);
      updated.success_case := coalesce(updated.success_case,'');
    end if;
    -- lowAmountFlag를 보내지 않은 요청(기존 앱·통계입력 동기화 등)은 기존 값을 그대로 둔다.
    updated.low_amount_flag := coalesce(updated.low_amount_flag, false);
    if coalesce(trim(updated.owner),'') = '' or coalesce(trim(updated.client),'') = '' or updated.report_date is null
      or coalesce(trim(updated.product),'') = '' or updated.type is null or updated.type not in ('신규','매출증대')
      or updated.amount is null or updated.amount < 0 or updated.amount <> trunc(updated.amount)
      or updated.amount > 9007199254740991 then raise exception 'invalid_request'; end if;
    if p_action = 'create' then
      insert into public.reports select updated.* returning * into updated;
    else
      update public.reports set report_date=updated.report_date,owner=updated.owner,client=updated.client,
        client_code=updated.client_code,branch_name=updated.branch_name,type=updated.type,product=updated.product,
        amount=updated.amount,collection_year=updated.collection_year,collection_month=updated.collection_month,
        prescription_done=updated.prescription_done,success_case=updated.success_case,
        low_amount_flag=updated.low_amount_flag
        where id=report_id returning * into updated;
    end if;
    result_value := jsonb_build_object('row',to_jsonb(updated));
  end if;
  insert into public.mutation_receipts values(p_operation_id,request_value,result_value,floor(extract(epoch from clock_timestamp())*1000));
  return result_value;
end;
$$;

-- 서버(service_role)만 실행할 수 있도록 기존 권한 그대로 유지
revoke all on function public.report_app_json(public.reports) from public, anon, authenticated;
grant execute on function public.report_app_json(public.reports) to service_role;
revoke all on function public.mutate_report_safe(text,jsonb,bigint,text,text) from public, anon, authenticated;
grant execute on function public.mutate_report_safe(text,jsonb,bigint,text,text) to service_role;

select pg_notify('pgrst','reload schema');
commit;

-- 확인: low_amount_flag 컬럼이 생겼고 기본값이 false인지 (true / false / false 가 나오면 정상)
select column_name, data_type, column_default, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'reports' and column_name = 'low_amount_flag';
