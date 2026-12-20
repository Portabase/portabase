export function DatabaseTreemapInfo() {
  return (
    <div className="text-xs space-y-1">
      <p className="font-medium">Database usage</p>
      <p>
        Backup footprint grouped by engine, database, project or organization.
        Helps find what consumes the most storage.
      </p>
      <p>
        One copy of each backup: Snapshots count their repository, Sync and
        Copy their replica, not the sum of their runs.
      </p>
      <p>
        The 11 largest are shown, the rest is grouped in &quot;+N more&quot;.
        Databases you cannot open are counted in &quot;Not visible to you&quot;.
      </p>
    </div>
  );
}
