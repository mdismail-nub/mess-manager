create or replace function public.mess_month_summary(_start date, _end date)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  _m uuid := public.my_mess_id();
begin
  if _m is null then
    raise exception 'Not allowed';
  end if;

  return json_build_object(
    'food', coalesce((
      select sum(amount)
      from public.mess_expenses
      where mess_id = _m and type = 'meal' and date >= _start and date < _end
    ), 0),
    'household', coalesce((
      select sum(amount)
      from public.mess_expenses
      where mess_id = _m and type = 'household' and date >= _start and date < _end
    ), 0),
    'total_meals', coalesce((
      select sum(breakfast + lunch + dinner)
      from public.mess_meals
      where mess_id = _m and date >= _start and date < _end
    ), 0),
    'deposits', coalesce((
      select sum(amount)
      from public.payments
      where mess_id = _m and date >= _start and date < _end
    ), 0),
    'active_members', (
      select count(*)
      from public.mess_members
      where mess_id = _m and status = 'active'
    )
  );
end
$$;
