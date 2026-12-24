// ============================================================
//  V54 — System: health check + market prices refresh
// ============================================================
//
//  healthCheck — onRequest. Public uptime/LB probe. NEVER touches
//  Firestore or Auth (the LB needs to know the FUNCTION is alive,
//  not that the whole stack is).
//
//  refreshMarketPrices — onSchedule('every 6 hours'). Scrapes
//  bashaier.net server-side (no CORS issue) + stores the parsed
//  prices in market_prices/latest.
// ============================================================

import { onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions/v2';
import { db, FieldValue, FUNCTION_REGION } from '../config.js';

/**
 * V54 — Public uptime / load-balancer health probe.
 *
 * Returns a tiny JSON payload with `ok: true`, a timestamp, the region,
 * and the build version. Used by:
 *   - Uptime monitors (UptimeRobot, Pingdom) for alerting.
 *   - The Cloud Load Balancer health-check path.
 *
 * NEVER touches Firestore or Auth — must be cheap (<50ms) and must never
 * fail due to a downstream outage. If Firestore is down, the LB should
 * STILL see this function as healthy (the function itself is up; the
 * outage is a separate incident).
 */
export const healthCheck = onRequest(
  { region: FUNCTION_REGION, memory: '128MiB', timeoutSeconds: 5, cors: true },
  (req, res) => {
    // Intentionally no Firestore/Auth reads. The LB needs to know the
    // FUNCTION is alive, not that the whole stack is.
    res.set('Cache-Control', 'no-store, max-age=0');
    res.json({
      ok: true,
      ts: Date.now(),
      region: FUNCTION_REGION,
      version: '54.0.0',
    });
  },
);

/**
 * أسعار السوق — جلب من المصدر مباشرة سيرفر-سايد (لا CORS)
 *
 * كانت تُجلب من client عبر بروكسيات CORS عامة مجانية (allorigins.win,
 * corsproxy.io, codetabs.com) — أي واحد فيهم يقدر يترجّع HTML مزيف
 * ويوهم المستخدمين بأسعار غلط، ومحدش فيهم SLA أو ضمان. سيرفر بيقدر
 * يكلّم bashaier.net مباشرة من غير مشكلة CORS (القيد ده بتاع المتصفح بس)،
 * فالحل الصحيح نقل الجلب هنا وتخزين النتيجة في market_prices/latest.
 *
 * V55 — حساب نسبة التغيّر (`change`) تلقائيًا وبالكامل سيرفر-سايد:
 * قبل الكتابة، بنقرأ آخر نسخة محفوظة (اللي كانت حقيقية من نفس المصدر)
 * وبنقارن avg الجديد بـ avg القديم لكل محصول (matching بالاسم). الناتج
 * نسبة تغيّر حقيقية 100% مبنية على بيانات فعلية من نشرتين متتاليتين —
 * مفيش أي رقم وهمي أو ثابت هنا. الدالة نفسها شغالة أوتوماتيك كل 6
 * ساعات (onSchedule) من غير أي تدخل يدوي.
 */
export const refreshMarketPrices = onSchedule('every 6 hours', async () => {
  const SOURCE_URL = 'https://bashaier.net/market-price/price-list';
  const docRef = db.collection('market_prices').doc('latest');

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    const res = await fetch(SOURCE_URL, { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) throw new Error(`bad status ${res.status}`);
    const html = await res.text();

    // استخراج بسيط بالـ regex بدل DOM parser (مش متاح في بيئة Node
    // الافتراضية بدون مكتبة إضافية) — بيقرأ صفوف الجدول <tr>...</tr>.
    const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const scraped: { crop: string; min: number; max: number; avg: number }[] = [];
    for (const row of rows) {
      const cells = (row.match(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi) || [])
        .map((c) => c.replace(/<[^>]+>/g, '').trim());
      if (cells.length < 4) continue;
      const crop = cells[0];
      const minStr = cells[1];
      const maxStr = cells[2];
      const avgStr = cells[3];
      if (minStr === undefined || maxStr === undefined || avgStr === undefined) continue;
      const min = parseFloat(minStr);
      const max = parseFloat(maxStr);
      const avg = parseFloat(avgStr);
      if (crop && crop.length > 1 && !Number.isNaN(min) && !Number.isNaN(max) && Number.isNaN(Number(crop))) {
        scraped.push({ crop, min, max, avg: Number.isNaN(avg) ? (min + max) / 2 : avg });
      }
    }

    if (scraped.length < 5) throw new Error(`insufficient rows parsed (${scraped.length})`);

    // اقرأ النشرة السابقة (لو موجودة) عشان نحسب نسبة التغيّر الحقيقية
    // بمقارنة avg الجديد بـ avg القديم لنفس المحصول.
    const prevSnap = await docRef.get();
    const prevPrices: { crop: string; avg: number }[] = prevSnap.exists
      ? (prevSnap.data()?.prices ?? [])
      : [];
    const prevAvgByCrop = new Map<string, number>();
    for (const p of prevPrices) {
      if (p && typeof p.crop === 'string' && typeof p.avg === 'number') {
        prevAvgByCrop.set(p.crop, p.avg);
      }
    }

    const prices = scraped.map((p) => {
      const prevAvg = prevAvgByCrop.get(p.crop);
      let change = 0;
      if (typeof prevAvg === 'number' && prevAvg > 0) {
        change = Math.round(((p.avg - prevAvg) / prevAvg) * 1000) / 10; // نسبة مئوية لأقرب رقم عشري
      }
      return { ...p, change };
    });

    await docRef.set({
      prices,
      updatedAt: FieldValue.serverTimestamp(),
      source: SOURCE_URL,
    });
    logger.info(`market_prices refreshed with ${prices.length} rows (change computed vs previous bulletin)`);
  } catch (err) {
    // ما بنمسحش آخر بيانات ناجحة لو الجلب فشل — بنسيب market_prices/latest
    // زي ما هو (بيانات قديمة أحسن من مفيش بيانات)، وبس بنسجل الخطأ.
    logger.error('Failed to refresh market prices', { err });
  }
});
