-- a channel's runs by creation time (GetNewestChannelRuns). The columns after createdts are the ones its filter reads:
-- with them in the index a run it leaves out never has its data read, which on a channel of thousands of task runs is
-- most of the query
CREATE INDEX IF NOT EXISTS idx_run_channeloid_createdts ON db_run (
    json_extract(data, '$.channeloid'),
    json_extract(data, '$.createdts'),
    json_extract(data, '$.stagerole'),
    json_extract(data, '$.parentleadoref'),
    json_extract(data, '$.dagoref'),
    json_extract(data, '$.mode')
);
