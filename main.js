// Each [data-zone] block in clocks.html names a time zone. Intl applies that
// zone's own rules, so neither daylight saving nor the visitor's zone matters.
const clocks = Array.from(document.querySelectorAll('[data-zone]'), (block) => ({
  time: block.querySelector('.digital-clock'),
  abbreviation: block.querySelector('.zone-abbr'),
  format: new Intl.DateTimeFormat('en-US', {
    timeZone: block.dataset.zone,
    hour12: true,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  }),
}));

function updateClocks() {
  const now = new Date();
  for (const clock of clocks) {
    const part = {};
    for (const { type, value } of clock.format.formatToParts(now)) part[type] = value;
    clock.time.textContent = `${part.hour}:${part.minute}:${part.second}`;
    clock.abbreviation.textContent = part.timeZoneName;
  }
}

updateClocks();
setInterval(updateClocks, 1000);
