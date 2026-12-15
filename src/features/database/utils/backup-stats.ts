export const backupSuccessRate = (total: number, successful: number, running: number): number | null => {
    const finished = total - running;
    return finished > 0 ? (successful / finished) * 100 : null;
};
