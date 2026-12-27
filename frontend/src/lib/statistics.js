const monthLabel = new Intl.DateTimeFormat('en', {
  month: 'short',
  year: 'numeric',
  // Month buckets are UTC YYYY-MM keys; formatting in the viewer's local
  // timezone would shift them by one month in negative UTC offsets.
  timeZone: 'UTC',
});

export function formatMonth(month) {
  const date = new Date(`${month}-01T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? month : monthLabel.format(date);
}

/** Which panel the Statistics page should render. Errors never show an empty state. */
export function statisticsPanel(loading, error, stats) {
  if (loading) return 'loading';
  if (error) return 'error';
  if (!stats || (stats.totalMemories ?? 0) === 0) return 'empty';
  return 'ready';
}
