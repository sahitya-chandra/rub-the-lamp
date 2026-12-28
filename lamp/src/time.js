// Reminders arrive as wall-clock time ("2027-01-01T16:00") in the user's zone.
export function validZone(zone) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function wallClock(date, zone) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, hourCycle: 'h23', weekday: 'long',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return { iso: `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`, weekday: p.weekday };
}

export function toUtc(local, zone) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) return null;
  const want = Date.parse(`${local}:00Z`);
  if (Number.isNaN(want)) return null;
  let guess = want;
  // Two passes settle the offset, including across a daylight-saving change.
  for (let i = 0; i < 2; i++) guess += want - Date.parse(`${wallClock(new Date(guess), zone).iso}:00Z`);
  return new Date(guess);
}
