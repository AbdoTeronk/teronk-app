export function timeAgo(ts: number, rtl: boolean): string {
  if (!ts) return '';
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return rtl ? 'الآن' : 'now';
  if (mins < 60) return rtl ? `منذ ${mins} د` : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return rtl ? `منذ ${hrs} س` : `${hrs}h ago`;
  return rtl ? `منذ ${Math.floor(hrs / 24)} يوم` : `${Math.floor(hrs / 24)}d ago`;
}
