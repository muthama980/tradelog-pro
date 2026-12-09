create table scanner_runs (
  id uuid default gen_random_uuid() primary key,
  status text not null default 'running',
  total_coins integer,
  coins_processed integer default 0,
  current_coin text,
  pumps_found integer default 0,
  trades_simulated integer default 0,
  started_at timestamptz default now(),
  completed_at timestamptz,
  settings jsonb
);

create table pump_events (
  id uuid default gen_random_uuid() primary key,
  run_id uuid references scanner_runs(id) on delete cascade,
  symbol text not null,
  pump_start_time timestamptz not null,
  pump_peak_time timestamptz not null,
  pump_start_price numeric not null,
  pump_peak_price numeric not null,
  pump_pct numeric not null,
  pump_duration_minutes integer not null,
  volume_surge_pct numeric,
  created_at timestamptz default now()
);

create table scanner_trades (
  id uuid default gen_random_uuid() primary key,
  run_id uuid references scanner_runs(id) on delete cascade,
  pump_event_id uuid references pump_events(id) on delete cascade,
  symbol text not null,
  entry_price numeric not null,
  entry_time timestamptz not null,
  exit_price numeric,
  exit_time timestamptz,
  stop_loss numeric not null,
  take_profit numeric not null,
  pnl_pct numeric,
  pnl_usd numeric,
  margin_used numeric,
  leverage integer,
  result text,
  r_multiple numeric,
  hold_duration_minutes integer,
  created_at timestamptz default now()
);

create table scanner_alerts (
  id uuid default gen_random_uuid() primary key,
  symbol text not null,
  alert_type text not null,
  message text not null,
  pump_pct numeric,
  entry_price numeric,
  stop_loss numeric,
  take_profit numeric,
  sent_at timestamptz default now()
);

create index idx_pump_events_symbol on pump_events(symbol);
create index idx_pump_events_time on pump_events(pump_peak_time);
create index idx_pump_events_run on pump_events(run_id);
create index idx_scanner_trades_symbol on scanner_trades(symbol);
create index idx_scanner_trades_run on scanner_trades(run_id);
create index idx_scanner_trades_result on scanner_trades(result);
