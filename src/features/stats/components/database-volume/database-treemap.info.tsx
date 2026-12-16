export function DatabaseTreemapInfo() {
  return (
    <div className="text-xs space-y-1">
      <p className="font-medium">Database usage</p>
      <p>
        Total backup size grouped by database engine (DBMS). Helps identify
        which engines consume the most storage.
      </p>
      <p>
        One copy of each backup: Snapshots count their repository, Sync and
        Copy their replica, not the sum of their runs.
      </p>
    </div>
  );
}
