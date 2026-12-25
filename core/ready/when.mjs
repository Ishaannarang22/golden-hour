// Times for the sample data, around now, so a sample always looks like a real day.
export const hours = (n) => new Date(Math.round((Date.now() + n * 3_600_000) / 300_000) * 300_000).toISOString();
export const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
