-- The "latest record_time per ship/source/locode/type" subquery (MAX(record_time)) used by the
-- timestamp queries could not use port_call_timestamp_update_key, as event_time sits between
-- event_type and record_time. This allows a backward index-only scan that stops at the first match.
create index if not exists port_call_timestamp_latest_record_idx
    on port_call_timestamp (ship_imo, event_source, location_locode, event_type, record_time)
    include (portcall_id);
