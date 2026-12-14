export function StorageTreemapInfo() {
  return (
    <div className="text-xs space-y-1">
      <p className="font-medium">Storage capacity</p>
      <p>
        Total size of backup files, grouped by storage channel or by storage
        type. Reflects the actual disk space used on each storage backend.
      </p>
      <p>
        Snapshots count their repository (measured by the daily maintenance,
        plus the runs since), Sync and Copy their replica after the latest run.
      </p>
    </div>
  );
}
