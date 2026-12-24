import { useMemo, useState } from 'react';
import { Calculator, ChevronDown, ChevronUp } from 'lucide-react';
import { computeTradeCost } from '../../lib/trade-helpers';

interface TradeCostCalculatorProps {
  unitPrice: number;
  unitLabel: string;
  currency: string;
  isRtl: boolean;
}

export default function TradeCostCalculator({
  unitPrice,
  unitLabel,
  currency,
  isRtl,
}: TradeCostCalculatorProps) {
  const [open, setOpen] = useState(false);
  const [quantity, setQuantity] = useState('100');
  const [distanceKm, setDistanceKm] = useState('50');
  const [ratePerKm, setRatePerKm] = useState('12');

  const result = useMemo(
    () =>
      computeTradeCost({
        unitPrice,
        quantity: Number(quantity),
        distanceKm: Number(distanceKm),
        ratePerKm: Number(ratePerKm),
      }),
    [unitPrice, quantity, distanceKm, ratePerKm],
  );

  const fmt = (n: number) => n.toLocaleString(isRtl ? 'ar-EG' : 'en-US', { maximumFractionDigits: 2 });

  return (
    <div className="rounded-xl border border-outline-variant/60 bg-surface-container-low/60 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-primary hover:bg-primary/5 transition-colors"
      >
        <span className="flex items-center gap-2">
          <Calculator className="w-4 h-4" />
          {isRtl ? 'حاسبة التكلفة التقديرية (الكمية + النقل)' : 'Estimated Cost Calculator (Qty + Transport)'}
        </span>
        {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
      </button>

      {open && (
        <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-outline-variant/40">
          <div className="grid grid-cols-3 gap-2">
            <label className="block space-y-1">
              <span className="text-3xs font-medium text-on-surface-variant">
                {isRtl ? `الكمية (${unitLabel})` : `Qty (${unitLabel})`}
              </span>
              <input
                type="number"
                min="1"
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest text-xs font-semibold text-on-surface focus:outline-none focus:border-primary"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-3xs font-medium text-on-surface-variant">
                {isRtl ? 'المسافة (كم)' : 'Distance (km)'}
              </span>
              <input
                type="number"
                min="0"
                step="any"
                value={distanceKm}
                onChange={(e) => setDistanceKm(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest text-xs font-semibold text-on-surface focus:outline-none focus:border-primary"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-3xs font-medium text-on-surface-variant">
                {isRtl ? 'سعر الكم (تقديري)' : 'Rate / km'}
              </span>
              <input
                type="number"
                min="0"
                step="any"
                value={ratePerKm}
                onChange={(e) => setRatePerKm(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest text-xs font-semibold text-on-surface focus:outline-none focus:border-primary"
              />
            </label>
          </div>

          {result && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              <div className="p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40">
                <div className="text-3xs text-on-surface-variant">{isRtl ? 'قيمة المنتج' : 'Goods'}</div>
                <div className="text-xs font-bold text-on-surface">{fmt(result.cropCost)} {currency}</div>
              </div>
              <div className="p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40">
                <div className="text-3xs text-on-surface-variant">{isRtl ? 'نقل تقديري' : 'Transport'}</div>
                <div className="text-xs font-bold text-on-surface">{fmt(result.transportCost)} {currency}</div>
              </div>
              <div className="p-2 rounded-lg bg-primary/10 border border-primary/25">
                <div className="text-3xs text-primary">{isRtl ? 'الإجمالي' : 'Total'}</div>
                <div className="text-xs font-extrabold text-primary">{fmt(result.totalCost)} {currency}</div>
              </div>
              <div className="p-2 rounded-lg bg-surface-container-lowest border border-outline-variant/40">
                <div className="text-3xs text-on-surface-variant">
                  {isRtl ? `واصل / ${unitLabel}` : `Delivered / ${unitLabel}`}
                </div>
                <div className="text-xs font-bold text-on-surface">{fmt(result.deliveredUnitCost)} {currency}</div>
              </div>
            </div>
          )}

          <p className="text-3xs text-on-surface-variant/80">
            {isRtl
              ? 'الأرقام تقديرية للمساعدة في الحساب السريع وتعتمد على اتفاقك الفعلي مع السائق والبائع.'
              : 'Estimates are for quick planning only; confirm final rates with seller and driver.'}
          </p>
        </div>
      )}
    </div>
  );
}
