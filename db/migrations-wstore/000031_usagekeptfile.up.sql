-- each transcript the usage keep read, as it was when read (mtime in UnixNano): a keep at startup reads again only
-- the sessions with a file that is new or changed since
CREATE TABLE db_usagekeptfile (
    path TEXT PRIMARY KEY,
    mtime INTEGER NOT NULL,
    size INTEGER NOT NULL
);
