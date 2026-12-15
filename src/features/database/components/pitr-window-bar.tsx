type WindowStretch = { from: string; to: string };

const timeOf = (value: string) => new Date(value).getTime();

export const PitrWindowBar = ({stretches}: { stretches: WindowStretch[] }) => {
    if (stretches.length === 0) return <div className="bg-muted h-2 w-full rounded-full"/>;
    const start = timeOf(stretches[0].from);
    const span = timeOf(stretches[stretches.length - 1].to) - start;
    const gaps = stretches.length - 1;
    return (
        <div
            role="img"
            aria-label={`Restore window, ${gaps} ${gaps === 1 ? "gap" : "gaps"}`}
            className="relative h-2 w-full overflow-hidden rounded-full bg-red-500"
        >
            {stretches.map((stretch) => {
                const left = span === 0 ? 0 : ((timeOf(stretch.from) - start) / span) * 100;
                const width = span === 0 ? 100 : Math.max(((timeOf(stretch.to) - timeOf(stretch.from)) / span) * 100, 1);
                return <div key={stretch.from} className="absolute inset-y-0 bg-green-500" style={{left: `${left}%`, width: `${width}%`}}/>;
            })}
        </div>
    );
};
