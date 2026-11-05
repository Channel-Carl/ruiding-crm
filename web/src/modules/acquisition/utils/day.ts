const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;

function utc8DateKey(value: string | number) {
  const time = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(time) ? new Date(time + UTC8_OFFSET_MS).toISOString().slice(0, 10) : '';
}

export function isUtc8Today(value: string, now = Date.now()) {
  const candidateDay = utc8DateKey(value);
  return candidateDay !== '' && candidateDay === utc8DateKey(now);
}
