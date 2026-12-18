-- Home devices: first-seen dates and hourly presence for the Home devices page.
-- Device ids are opaque keyed hashes made on the home machine; no MAC or IP address is stored.

CREATE TABLE home_devices (
  id TEXT PRIMARY KEY,
  -- 0 means the device was already on the network when tracking began (never shown as "new").
  first_seen_at INTEGER NOT NULL,
  -- Latest UTC hour index (epoch / 3600) the device was seen in; used for pruning.
  last_seen_hour INTEGER NOT NULL
);

CREATE TABLE home_device_presence (
  device_id TEXT NOT NULL,
  -- UTC day index (epoch / 86400).
  day INTEGER NOT NULL,
  -- Bit h is set when the device was seen online during UTC hour h of that day.
  hours INTEGER NOT NULL,
  PRIMARY KEY (device_id, day)
);

CREATE INDEX idx_home_device_presence_day ON home_device_presence (day);
