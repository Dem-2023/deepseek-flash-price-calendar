window.__ModuleLoader__.load({
  id: '@local/deepseek-flash-price-calendar',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useId, useMemo, useRef, useState } = React;

    const NS = 'deepseekFlashPricing';
    const STORAGE_KEY = 'dsh.deepseek-flash-price-calendar.collapsed';
    const ZONE_STORAGE_KEY = 'dsh.deepseek-flash-price-calendar.zone';
    const HOUR_MS = 3_600_000;
    const DAY_MS = 86_400_000;
    const ZONES = {
      china: { offset: 480 },
      moscow: { offset: 180 },
    };

    // ---- Pure schedule logic; it has no React dependency. ----
    // Official rule, checked 2026-12-15:
    // https://api-docs.deepseek.com/quick_start/pricing/
    // Peak hours are 09:00-12:00 and 14:00-18:00 Beijing time, Monday-Friday,
    // excluding Chinese public holidays. Peak prices are twice off-peak prices.
    // The holiday dates below use the rest-day windows published by the State
    // Council for 2026 and 2027. Swapped weekend workdays stay off-peak because
    // the official rule excludes only public holidays, not adjusted workdays.
    const HOLIDAY_RANGES = [
      // 2026: https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm
      ['2026-01-01', '2026-01-03'],
      ['2026-02-15', '2026-02-23'],
      ['2026-04-04', '2026-04-06'],
      ['2026-05-01', '2026-05-05'],
      ['2026-06-19', '2026-06-21'],
      ['2026-09-25', '2026-09-27'],
      ['2026-10-01', '2026-10-07'],
      // 2027: https://www.gov.cn/zhengce/content/202611/content_7085101.htm
      ['2027-01-01', '2027-01-03'],
      ['2027-02-05', '2027-02-13'],
      ['2027-04-03', '2027-04-05'],
      ['2027-05-01', '2027-05-05'],
      ['2027-06-09', '2027-06-09'],
      ['2027-09-15', '2027-09-15'],
      ['2027-10-01', '2027-10-07'],
    ];

    function pad2(value) {
      return String(value).padStart(2, '0');
    }

    function dateKey(year, month, day) {
      return year + '-' + pad2(month + 1) + '-' + pad2(day);
    }

    function expandHolidayRanges() {
      const holidays = new Set();
      for (const [startKey, endKey] of HOLIDAY_RANGES) {
        const [sy, sm, sd] = startKey.split('-').map(Number);
        const [ey, em, ed] = endKey.split('-').map(Number);
        let cursor = Date.UTC(sy, sm - 1, sd);
        const last = Date.UTC(ey, em - 1, ed);
        while (cursor <= last) {
          const date = new Date(cursor);
          holidays.add(dateKey(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
          cursor += DAY_MS;
        }
      }
      return holidays;
    }

    const HOLIDAYS = expandHolidayRanges();
    const HOLIDAY_YEARS = new Set(HOLIDAY_RANGES.map(([startKey]) => Number(startKey.slice(0, 4))));

    function partsAt(instant, offsetMinutes) {
      const shifted = new Date(instant.getTime() + offsetMinutes * 60_000);
      return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth(),
        day: shifted.getUTCDate(),
        hour: shifted.getUTCHours(),
        minute: shifted.getUTCMinutes(),
      };
    }

    function zonedInstant(year, month, day, hour, minute, offsetMinutes) {
      return new Date(Date.UTC(year, month, day, hour, minute) - offsetMinutes * 60_000);
    }

    function utcWeekday(year, month, day) {
      return new Date(Date.UTC(year, month, day)).getUTCDay();
    }

    function isPeakAt(instant) {
      const beijing = partsAt(instant, ZONES.china.offset);
      const weekday = utcWeekday(beijing.year, beijing.month, beijing.day);
      if (weekday === 0 || weekday === 6) return false;
      if (HOLIDAYS.has(dateKey(beijing.year, beijing.month, beijing.day))) return false;
      return (beijing.hour >= 9 && beijing.hour < 12)
        || (beijing.hour >= 14 && beijing.hour < 18);
    }

    function nextPeakChange(instant) {
      const current = isPeakAt(instant);
      let stamp = Math.floor(instant.getTime() / HOUR_MS) * HOUR_MS + HOUR_MS;
      for (let index = 0; index < 24 * 15; index += 1) {
        const candidate = new Date(stamp);
        if (isPeakAt(candidate) !== current) return candidate;
        stamp += HOUR_MS;
      }
      return null;
    }

    function weekStartAt(instant, offsetMinutes) {
      const local = partsAt(instant, offsetMinutes);
      const base = Date.UTC(local.year, local.month, local.day);
      const weekday = utcWeekday(local.year, local.month, local.day);
      const daysSinceMonday = (weekday + 6) % 7;
      const monday = new Date(base - daysSinceMonday * DAY_MS);
      return {
        year: monday.getUTCFullYear(),
        month: monday.getUTCMonth(),
        day: monday.getUTCDate(),
      };
    }

    function weekKeyAt(instant, offsetMinutes) {
      const start = weekStartAt(instant, offsetMinutes);
      return dateKey(start.year, start.month, start.day);
    }

    function cellAtInstant(instant, offsetMinutes) {
      const local = partsAt(instant, offsetMinutes);
      const weekStart = weekStartAt(instant, offsetMinutes);
      const weekday = utcWeekday(local.year, local.month, local.day);
      return {
        day: (weekday + 6) % 7,
        hour: local.hour,
        weekKey: dateKey(weekStart.year, weekStart.month, weekStart.day),
      };
    }

    const formatterCache = new Map();

    function formatter(localeTag, options) {
      const cacheKey = localeTag + '|' + JSON.stringify(options);
      let instance = formatterCache.get(cacheKey);
      if (instance === undefined) {
        try {
          instance = new Intl.DateTimeFormat(localeTag, options);
        } catch {
          instance = new Intl.DateTimeFormat('en-US', options);
        }
        formatterCache.set(cacheKey, instance);
      }
      return instance;
    }

    function weekdayShort(dayDate, localeTag) {
      return formatter(localeTag, { weekday: 'short', timeZone: 'UTC' }).format(dayDate);
    }

    function dateShort(parts, localeTag) {
      return formatter(localeTag, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(Date.UTC(parts.year, parts.month, parts.day)));
    }

    function clock(parts) {
      return pad2(parts.hour) + ':' + pad2(parts.minute);
    }

    function sameDate(a, b) {
      return a.year === b.year && a.month === b.month && a.day === b.day;
    }

    function formatRange(start, end, offsetMinutes, localeTag) {
      const from = partsAt(start, offsetMinutes);
      const to = partsAt(end, offsetMinutes);
      const fromDate = dateShort(from, localeTag);
      if (sameDate(from, to)) {
        return fromDate + ', ' + clock(from) + '–' + clock(to);
      }
      return fromDate + ', ' + clock(from) + ' – ' + dateShort(to, localeTag) + ', ' + clock(to);
    }

    function formatUntil(nextChange, now, localeTag, t, zoneKey) {
      const offset = ZONES[zoneKey].offset;
      const next = partsAt(nextChange, offset);
      const current = partsAt(now, offset);
      const time = clock(next);
      const zone = t('zone.abbr.' + zoneKey);
      if (sameDate(next, current)) {
        return t('until.today', { time, zone });
      }
      const daysApart = (
        Date.UTC(next.year, next.month, next.day)
        - Date.UTC(current.year, current.month, current.day)
      ) / DAY_MS;
      if (daysApart === 1) {
        return t('until.tomorrow', { time, zone });
      }
      return t('until.date', {
        date: dateShort(next, localeTag),
        time,
        zone,
      });
    }

    function buildWeek(weekKey, zoneKey, localeTag, t) {
      const [year, month, day] = weekKey.split('-').map(Number);
      const zoneOffset = ZONES[zoneKey].offset;
      const rows = [];
      let missingHolidayYears = false;

      for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
        const dayDate = new Date(Date.UTC(year, month - 1, day + dayIndex));
        const cells = [];

        for (let hour = 0; hour < 24; hour += 1) {
          const start = zonedInstant(
            dayDate.getUTCFullYear(),
            dayDate.getUTCMonth(),
            dayDate.getUTCDate(),
            hour,
            0,
            zoneOffset,
          );
          const end = new Date(start.getTime() + HOUR_MS);
          const peak = isPeakAt(start);
          const beijing = partsAt(start, ZONES.china.offset);
          if (!HOLIDAY_YEARS.has(beijing.year)) missingHolidayYears = true;

          const chinaRange = formatRange(start, end, ZONES.china.offset, localeTag);
          const moscowRange = formatRange(start, end, ZONES.moscow.offset, localeTag);
          const state = peak ? t('state.peak') : t('state.off');

          cells.push({
            key: dayIndex + '-' + hour,
            hour,
            peak,
            chinaRange,
            moscowRange,
            ariaLabel: t('grid.cell', { china: chinaRange, moscow: moscowRange, state }),
          });
        }

        rows.push({
          key: String(dayIndex),
          label: weekdayShort(dayDate, localeTag) + ' ' + dayDate.getUTCDate(),
          cells,
        });
      }

      return { rows, missingHolidayYears };
    }
    // ---- End pure schedule logic. ----

    const DICTIONARIES = {
      en: {
        'intl.locale': 'en-US',
        title: 'DeepSeek Flash 4.1 · token pricing',
        'aria.schedule': 'DeepSeek Flash 4.1 token-pricing calendar',
        'collapse': 'Collapse price calendar',
        'status.off': 'cheaper now',
        'status.peak': 'pricier now',
        'legend.off': 'cheaper · −50% off peak',
        'legend.peak': 'pricier · 2× off-peak',
        'legend.hint': 'Peak hours are weekdays in China, 09:00–12:00 and 14:00–18:00 Beijing time, excluding Chinese public holidays. Peak prices are twice off-peak prices.',
        'state.off': 'cheaper · −50%',
        'state.peak': 'pricier · ×2',
        'multiplier.off': '−50%',
        'multiplier.peak': '×2',
        'zone.china': 'China (UTC+8)',
        'zone.moscow': 'Moscow (UTC+3)',
        'zone.short.china': 'China',
        'zone.short.moscow': 'Moscow',
        'zone.caption': 'Grid',
        'zone.switch': 'Calendar time zone',
        'zone.abbr.china': 'UTC+8',
        'zone.abbr.moscow': 'MSK',
        'grid.label': 'Weekly price calendar: {zone}, Monday to Sunday, 24 hours',
        'grid.cell': 'China: {china}; Moscow: {moscow}; {state}',
        'grid.hint': 'Use the arrow keys to move by hour; Home and End jump to the edges of the day.',
        'axis.end': 'to 23:59',
        'until.today': 'until {time} {zone}',
        'until.tomorrow': 'until tomorrow, {time} {zone}',
        'until.date': 'until {date}, {time} {zone}',
        'notice.holidays': 'Chinese holidays are included for 2026–2027; other years count weekdays only.',
      },
      zh: {
        'intl.locale': 'zh-CN',
        title: 'DeepSeek Flash 4.1 · Token 价格',
        'aria.schedule': 'DeepSeek Flash 4.1 Token 价格日历',
        'collapse': '收起价格日历',
        'status.off': '现在更便宜',
        'status.peak': '现在更贵',
        'legend.off': '更便宜 · 峰时 5 折',
        'legend.peak': '更贵 · 平时 2 倍',
        'legend.hint': '峰时为北京时间周一至周五 09:00–12:00、14:00–18:00，中国法定节假日除外。峰时价格是平时的两倍。',
        'state.off': '更便宜 · −50%',
        'state.peak': '更贵 · ×2',
        'multiplier.off': '−50%',
        'multiplier.peak': '×2',
        'zone.china': '中国（UTC+8）',
        'zone.moscow': '莫斯科（UTC+3）',
        'zone.short.china': '中国',
        'zone.short.moscow': '莫斯科',
        'zone.caption': '网格',
        'zone.switch': '日历时区',
        'zone.abbr.china': '北京时间',
        'zone.abbr.moscow': '莫斯科时间',
        'grid.label': '{zone}周价格日历：周一至周日，24 小时',
        'grid.cell': '中国：{china}；莫斯科：{moscow}；{state}',
        'grid.hint': '使用方向键按小时移动；Home 和 End 可跳到一天的开始或结束。',
        'axis.end': '至 23:59',
        'until.today': '至 {time} {zone}',
        'until.tomorrow': '至明天 {time} {zone}',
        'until.date': '至 {date} {time} {zone}',
        'notice.holidays': '中国法定节假日数据覆盖 2026–2027 年；其他年份仅按工作日计算。',
      },
      ru: {
        'intl.locale': 'ru-RU',
        title: 'DeepSeek Flash 4.1 · цена токенов',
        'aria.schedule': 'Календарь цен DeepSeek Flash 4.1',
        'collapse': 'Свернуть календарь цен',
        'status.off': 'сейчас дешевле',
        'status.peak': 'сейчас дороже',
        'legend.off': 'дешевле · −50% от пика',
        'legend.peak': 'дороже · ×2 к цене вне пика',
        'legend.hint': 'Пик: будни КНР, 09:00–12:00 и 14:00–18:00 по Пекину, кроме официальных праздников КНР. В пик цена вдвое выше, чем вне пика.',
        'state.off': 'дешевле · −50%',
        'state.peak': 'дороже · ×2',
        'multiplier.off': '−50%',
        'multiplier.peak': '×2',
        'zone.china': 'Китай (UTC+8)',
        'zone.moscow': 'Москва (UTC+3)',
        'zone.short.china': 'Китай',
        'zone.short.moscow': 'Москва',
        'zone.caption': 'Сетка',
        'zone.switch': 'Часовой пояс календаря',
        'zone.abbr.china': 'UTC+8',
        'zone.abbr.moscow': 'МСК',
        'grid.label': 'Недельный календарь цен: {zone}, с понедельника по воскресенье, 24 часа',
        'grid.cell': 'Китай: {china}; Москва: {moscow}; {state}',
        'grid.hint': 'Стрелки перемещают по часам; Home и End — к началу и концу дня.',
        'axis.end': 'до 23:59',
        'until.today': 'до {time} {zone}',
        'until.tomorrow': 'до завтра, {time} {zone}',
        'until.date': 'до {date}, {time} {zone}',
        'notice.holidays': 'Праздники КНР учтены на 2026–2027 годы; в остальные годы — только будни.',
      },
    };

    const CSS = `
.dfp-root {
  box-sizing: border-box;
  flex: none;
  overflow: hidden;
  margin: 0 auto;
  width: calc(
    100% -
    var(--dsh-composer-side-clearance, 0px) -
    var(--dsh-composer-side-clearance, 0px) -
    var(--dsh-composer-dock-inset, 0px) -
    var(--dsh-composer-dock-inset, 0px) -
    var(--dsh-composer-dock-inset, 0px) -
    var(--dsh-composer-dock-inset, 0px)
  );
  max-width: calc(
    var(--dsh-composer-card-max-width, 100%) -
    var(--dsh-composer-dock-inset, 0px) -
    var(--dsh-composer-dock-inset, 0px) -
    var(--dsh-composer-dock-inset, 0px) -
    var(--dsh-composer-dock-inset, 0px)
  );
  border: 0;
  border-radius: var(--dsw-radius-lg, 16px);
  background: var(--dsw-specific-menu, var(--dsw-alias-bg-overlay));
  backdrop-filter: var(--dsw-menu-backdrop-filter, none);
  box-shadow: var(--dsw-elevation-panel, none);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: calc(var(--dsh-content-font-size-secondary, 13px) - 1px);
  line-height: 1.45;
  text-align: left;
  --dfp-off-fill: color-mix(
    in srgb,
    var(--dsw-alias-state-success-secondary, var(--dsw-alias-state-success-primary)) 65%,
    var(--dsw-alias-label-primary)
  );
  --dfp-peak-fill: color-mix(
    in srgb,
    var(--dsw-alias-state-error-secondary, var(--dsw-alias-state-error-primary)) 65%,
    var(--dsw-alias-label-primary)
  );
}
.dfp-root *,
.dfp-root *::before,
.dfp-root *::after {
  box-sizing: border-box;
}
.dfp-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 6px 12px 8px;
}
.dfp-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
}
.dfp-toggle,
.dfp-summary {
  display: flex;
  flex-wrap: wrap;
  flex: 1 1 220px;
  align-items: center;
  gap: 2px 8px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
}
.dfp-toggle {
  cursor: pointer;
}
.dfp-toggle:focus-visible,
.dfp-collapse:focus-visible,
.dfp-zone-button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
  border-radius: 6px;
}
.dfp-lead {
  display: grid;
  flex: none;
  width: 16px;
  height: 16px;
  place-items: center;
  color: var(--dsw-alias-label-tertiary);
}
.dfp-glyph-off {
  fill: var(--dsw-alias-state-success-primary);
}
.dfp-glyph-peak {
  fill: var(--dsw-alias-state-error-primary);
}
.dfp-title {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-primary);
  font-size: 1.08em;
  font-weight: 500;
  line-height: 1.7;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dfp-status,
.dfp-inspect-state {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 999px;
  color: var(--dsw-alias-label-primary);
  font-size: 0.92em;
  font-weight: 500;
  line-height: 1.45;
  white-space: nowrap;
}
.dfp-status[data-state='off'],
.dfp-inspect-state[data-state='off'] {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
  --dfp-dot-color: var(--dsw-alias-state-success-primary);
}
.dfp-status[data-state='peak'],
.dfp-inspect-state[data-state='peak'] {
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent);
  --dfp-dot-color: var(--dsw-alias-state-error-primary);
}
.dfp-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--dfp-dot-color, currentColor);
}
.dfp-meta {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  font-size: 0.92em;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dfp-chevron {
  display: grid;
  flex: none;
  place-items: center;
  color: var(--dsw-alias-label-tertiary);
}
.dfp-chevron svg {
  transition: transform 120ms ease;
}
.dfp-toggle[aria-expanded='false'] .dfp-chevron svg {
  transform: rotate(180deg);
}
.dfp-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  min-width: 0;
  margin-left: auto;
}
.dfp-collapse {
  display: grid;
  flex: none;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
@media (hover: hover) {
  .dfp-collapse:hover {
    color: var(--dsw-alias-label-secondary);
    background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent);
  }
}
.dfp-zone-switch {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 2px;
  padding: 2px 2px 2px 0;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 32%, transparent);
}
.dfp-zone-caption {
  padding: 0 4px 0 7px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 0.92em;
  line-height: 1.45;
  white-space: nowrap;
}
.dfp-zone-button {
  padding: 1px 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  font: inherit;
  font-size: 0.92em;
  line-height: 1.45;
  white-space: nowrap;
  cursor: pointer;
}
.dfp-zone-button[aria-pressed='true'] {
  color: var(--dsw-alias-label-primary);
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent);
}
@media (hover: hover) {
  .dfp-zone-button:hover[aria-pressed='false'] {
    color: var(--dsw-alias-label-secondary);
    background: color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent);
  }
}
.dfp-content {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
.dfp-content[hidden] {
  display: none;
}
.dfp-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  color: var(--dsw-alias-label-secondary);
  font-size: 0.92em;
  line-height: 1.45;
}
.dfp-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.dfp-swatch {
  display: inline-block;
  flex: none;
  width: 16px;
  height: 10px;
  border-radius: 3px;
}
.dfp-timetable {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dfp-axis {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 12px;
}
.dfp-day-spacer {
  flex: none;
  width: 36px;
}
.dfp-ticks {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 0 2px;
  min-width: 0;
}
.dfp-tick {
  position: relative;
  top: 0px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 0.85em;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  text-align: center;
  white-space: nowrap;
}
.dfp-tick-end {
  grid-row: 1;
  grid-column: 23 / span 2;
  text-align: right;
  justify-self: stretch;
}
.dfp-grid {
  display: flex;
  flex-direction: column;
  gap: 0;
}
.dfp-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.dfp-day {
  flex: none;
  width: 36px;
  overflow: hidden;
  color: var(--dsw-alias-label-tertiary);
  font-size: 0.92em;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dfp-day[data-current-day='true'] {
  color: var(--dsw-alias-label-primary);
  font-weight: 500;
}
.dfp-cells {
  display: grid;
  flex: 1 1 auto;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 0 2px;
  min-width: 0;
}
.dfp-cell {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
  height: 18px;
  padding: 2px 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.dfp-cell-fill {
  display: block;
  width: 100%;
  height: 14px;
  border-radius: 3px;
}
.dfp-cell[data-level='off'] .dfp-cell-fill,
.dfp-swatch[data-level='off'] {
  background-color: var(--dfp-off-fill);
}
.dfp-cell[data-level='peak'] .dfp-cell-fill,
.dfp-swatch[data-level='peak'] {
  background-color: var(--dfp-peak-fill);
  background-image: repeating-linear-gradient(
    135deg,
    color-mix(in srgb, var(--dsw-alias-bg-base) 55%, transparent) 0 1px,
    transparent 1px 5px
  );
}
.dfp-cell[data-current='true'] .dfp-cell-fill {
  box-shadow: inset 0 0 0 2px var(--dsw-alias-bg-base);
}
.dfp-cell[data-inspected='true'],
.dfp-cell:focus-visible {
  z-index: 1;
}
.dfp-cell[data-inspected='true'] .dfp-cell-fill,
.dfp-cell:focus-visible .dfp-cell-fill {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.dfp-inspector {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px 12px;
  min-height: 18px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 0.92em;
  line-height: 1.45;
}
.dfp-inspect-item {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
  max-width: 100%;
}
.dfp-zone-tag {
  color: var(--dsw-alias-label-secondary);
  font-weight: 500;
  white-space: nowrap;
}
.dfp-range {
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.dfp-inspect-state {
  margin-left: auto;
}
.dfp-notice {
  padding: 5px 8px;
  border-radius: 8px;
  color: var(--dsw-alias-label-secondary);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
  font-size: 0.92em;
  line-height: 1.45;
}
.dfp-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
`;

    function CalendarGlyph() {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: 16,
        height: 16,
        fill: 'none',
        'aria-hidden': true,
        focusable: 'false',
      },
        h('rect', {
          x: 3.5,
          y: 5.5,
          width: 17,
          height: 15,
          rx: 4,
          stroke: 'currentColor',
          strokeWidth: 1.5,
        }),
        h('path', { d: 'M3.5 10.5h17', stroke: 'currentColor', strokeWidth: 1.5 }),
        h('path', { d: 'M8 3.5v4M16 3.5v4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
        h('rect', { x: 7, y: 13, width: 3, height: 2.5, rx: 0.8, className: 'dfp-glyph-off' }),
        h('rect', { x: 11.5, y: 13, width: 3, height: 2.5, rx: 0.8, className: 'dfp-glyph-off' }),
        h('rect', { x: 16, y: 13, width: 3, height: 2.5, rx: 0.8, className: 'dfp-glyph-peak' }),
      );
    }

    function ChevronGlyph() {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: 16,
        height: 16,
        fill: 'none',
        'aria-hidden': true,
        focusable: 'false',
      },
        h('path', {
          d: 'M6 9l6 6 6-6',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      );
    }

    function readCollapsed() {
      try {
        return window.localStorage.getItem(STORAGE_KEY) === '1';
      } catch {
        return false;
      }
    }

    function readZone() {
      try {
        return window.localStorage.getItem(ZONE_STORAGE_KEY) === 'china' ? 'china' : 'moscow';
      } catch {
        return 'moscow';
      }
    }

    function FlashPriceSchedule({ t }) {
      const [now, setNow] = useState(() => new Date());
      const [zone, setZone] = useState(readZone);
      const [collapsed, setCollapsed] = useState(readCollapsed);
      const [hovered, setHovered] = useState(null);
      const [focused, setFocused] = useState(null);
      const gridRef = useRef(null);
      const contentId = 'dfp-' + useId().replace(/[^A-Za-z0-9_-]/g, '');
      const hintId = contentId + '-hint';
      const zoneOffset = ZONES[zone].offset;
      const localeTag = t('intl.locale');
      const weekKey = weekKeyAt(now, zoneOffset);
      const week = useMemo(
        () => buildWeek(weekKey, zone, localeTag, t),
        [weekKey, zone, localeTag, t],
      );

      useEffect(() => {
        const timer = window.setInterval(() => setNow(new Date()), 30_000);
        return () => window.clearInterval(timer);
      }, []);

      useEffect(() => {
        try {
          window.localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0');
        } catch {
          // Storage is optional; the widget still works without persistence.
        }
      }, [collapsed]);

      useEffect(() => {
        try {
          window.localStorage.setItem(ZONE_STORAGE_KEY, zone);
        } catch {
          // Storage is optional; the grid still switches for this mount.
        }
      }, [zone]);

      const current = cellAtInstant(now, zoneOffset);
      const inspected = hovered ?? focused ?? current;
      const inspectedRow = week.rows[inspected.day];
      const inspectedCell = inspectedRow.cells[inspected.hour];
      const currentKey = current.day + '-' + current.hour;
      const inspectedKey = inspected.day + '-' + inspected.hour;
      const focusTarget = focused ?? current;
      const focusKey = focusTarget.day + '-' + focusTarget.hour;
      const inspectedZones = zone === 'china' ? ['china', 'moscow'] : ['moscow', 'china'];
      const nowPeak = isPeakAt(now);
      const next = nextPeakChange(now);
      const until = next === null ? '' : formatUntil(next, now, localeTag, t, zone);
      const multiplier = nowPeak ? t('multiplier.peak') : t('multiplier.off');
      const meta = until === '' ? multiplier : multiplier + ' · ' + until;

      function handleGridBlur(event) {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setFocused(null);
        }
      }

      function moveFocus(day, hour, key) {
        let nextDay = day;
        let nextHour = hour;
        if (key === 'ArrowLeft') nextHour = Math.max(0, hour - 1);
        else if (key === 'ArrowRight') nextHour = Math.min(23, hour + 1);
        else if (key === 'ArrowUp') nextDay = Math.max(0, day - 1);
        else if (key === 'ArrowDown') nextDay = Math.min(6, day + 1);
        else if (key === 'Home') nextHour = 0;
        else if (key === 'End') nextHour = 23;

        if (nextDay === day && nextHour === hour) return;
        setHovered(null);
        setFocused({ day: nextDay, hour: nextHour });
        window.requestAnimationFrame(() => {
          const target = gridRef.current?.querySelector(
            '[data-cell="' + nextDay + '-' + nextHour + '"]',
          );
          if (target && typeof target.focus === 'function') target.focus();
        });
      }

      function handleCellKeyDown(event, day, hour) {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        moveFocus(day, hour, event.key);
      }

      function chooseZone(nextZone) {
        setZone(nextZone);
        setHovered(null);
        setFocused(null);
      }

      const ticks = [];
      for (let hour = 0; hour < 24; hour += 1) {
        ticks.push(h(
          'span',
          { key: hour, className: 'dfp-tick', style: { gridColumn: hour + 1 } },
          hour % 3 === 0 ? pad2(hour) : '',
        ));
      }
      ticks.push(h(
        'span',
        { key: 'end', className: 'dfp-tick dfp-tick-end' },
        t('axis.end'),
      ));

      const summaryNodes = [
        h('span', { key: 'lead', className: 'dfp-lead', 'aria-hidden': true }, h(CalendarGlyph)),
        h('span', { key: 'title', className: 'dfp-title' }, t('title')),
        h('span', {
          key: 'status',
          className: 'dfp-status',
          'data-state': nowPeak ? 'peak' : 'off',
        },
          h('span', { className: 'dfp-dot', 'aria-hidden': true }),
          nowPeak ? t('status.peak') : t('status.off'),
        ),
        h('span', { key: 'meta', className: 'dfp-meta' }, meta),
      ];

      return h('section', {
        className: 'dfp-root',
        'aria-label': t('aria.schedule'),
      },
        h('style', null, CSS),
        h('div', { className: 'dfp-body' },
          h('div', { className: 'dfp-header' },
            collapsed
              ? h('button', {
                type: 'button',
                className: 'dfp-toggle',
                'aria-expanded': false,
                'aria-controls': contentId,
                onClick: () => setCollapsed(false),
              },
                ...summaryNodes,
                h('span', { className: 'dfp-chevron', 'aria-hidden': true }, h(ChevronGlyph)),
              )
              : h(React.Fragment, null,
                h('div', { className: 'dfp-summary' }, ...summaryNodes),
                h('div', { className: 'dfp-actions' },
                  h('div', {
                    className: 'dfp-zone-switch',
                    role: 'group',
                    'aria-label': t('zone.switch'),
                  },
                    h('span', {
                      className: 'dfp-zone-caption',
                      'aria-hidden': true,
                    }, t('zone.caption')),
                    ...['moscow', 'china'].map(key => h('button', {
                      key,
                      type: 'button',
                      className: 'dfp-zone-button',
                      'aria-pressed': zone === key,
                      onClick: () => chooseZone(key),
                    }, t('zone.short.' + key))),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'dfp-collapse',
                    'aria-expanded': true,
                    'aria-controls': contentId,
                    'aria-label': t('collapse'),
                    title: t('collapse'),
                    onClick: () => setCollapsed(true),
                  },
                    h('span', { className: 'dfp-chevron', 'aria-hidden': true }, h(ChevronGlyph)),
                  ),
                ),
              ),
          ),
          h('div', {
            id: contentId,
            className: 'dfp-content',
            hidden: collapsed,
          },
            h('div', {
              className: 'dfp-legend',
              title: t('legend.hint'),
            },
              h('span', { className: 'dfp-legend-item' },
                h('span', { className: 'dfp-swatch', 'data-level': 'off', 'aria-hidden': true }),
                t('legend.off'),
              ),
              h('span', { className: 'dfp-legend-item' },
                h('span', { className: 'dfp-swatch', 'data-level': 'peak', 'aria-hidden': true }),
                t('legend.peak'),
              ),
            ),
            h('span', {
              id: hintId,
              className: 'dfp-sr-only',
            }, t('grid.hint')),
            h('div', { className: 'dfp-timetable' },
              h('div', { className: 'dfp-axis', 'aria-hidden': true },
                h('span', { className: 'dfp-day-spacer' }),
                h('div', { className: 'dfp-ticks' }, ...ticks),
              ),
              h('div', {
                ref: gridRef,
                className: 'dfp-grid',
                role: 'group',
                'aria-label': t('grid.label', { zone: t('zone.' + zone) }),
                'aria-describedby': hintId,
                onMouseLeave: () => setHovered(null),
                onBlur: handleGridBlur,
              },
                ...week.rows.map((row, dayIndex) => h('div', {
                  key: row.key,
                  className: 'dfp-row',
                },
                  h('span', {
                    className: 'dfp-day',
                    'data-current-day': dayIndex === current.day ? 'true' : undefined,
                  }, row.label),
                  h('div', { className: 'dfp-cells' },
                    ...row.cells.map(cell => h('button', {
                      key: cell.key,
                      type: 'button',
                      className: 'dfp-cell',
                      'data-cell': cell.key,
                      'data-level': cell.peak ? 'peak' : 'off',
                      'data-current': cell.key === currentKey ? 'true' : undefined,
                      'data-inspected': cell.key === inspectedKey ? 'true' : undefined,
                      'aria-label': cell.ariaLabel,
                      'aria-current': cell.key === currentKey ? 'time' : undefined,
                      tabIndex: cell.key === focusKey ? 0 : -1,
                      onMouseEnter: () => setHovered({ day: dayIndex, hour: cell.hour }),
                      onFocus: () => setFocused({ day: dayIndex, hour: cell.hour }),
                      onClick: () => setHovered({ day: dayIndex, hour: cell.hour }),
                      onKeyDown: event => handleCellKeyDown(event, dayIndex, cell.hour),
                    }, h('span', { className: 'dfp-cell-fill' }))),
                  ),
                )),
              ),
            ),
            h('div', { className: 'dfp-inspector' },
              ...inspectedZones.map(key => h('div', {
                key,
                className: 'dfp-inspect-item',
              },
                h('span', { className: 'dfp-zone-tag' }, t('zone.' + key)),
                h('span', { className: 'dfp-range' },
                  key === 'china' ? inspectedCell.chinaRange : inspectedCell.moscowRange),
              )),
              h('span', {
                className: 'dfp-inspect-state',
                'data-state': inspectedCell.peak ? 'peak' : 'off',
              },
                h('span', { className: 'dfp-dot', 'aria-hidden': true }),
                inspectedCell.peak ? t('state.peak') : t('state.off'),
              ),
            ),
            week.missingHolidayYears && h('div', {
              className: 'dfp-notice',
              role: 'note',
            }, t('notice.holidays')),
          ),
        ),
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NS, DICTIONARIES),
          'deepseek-flash-price-calendar: dictionaries',
        );
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'deepseek-flash-price-calendar',
          order: 15,
          locale: NS,
        }, FlashPriceSchedule));
      },
    };
  },
});
