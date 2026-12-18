export function formatQuantity(value) {
  if(value!==0&&Math.abs(value)<.001)return value.toExponential(2);
  return value.toLocaleString('en-US',{maximumSignificantDigits:4});
}

export const loadUnitFactors = {lbf: 4.4482216152605, kg: 9.80665, stone: 14 * 4.4482216152605, N: 1};
const loadUnitLabels = {lbf: 'lb', kg: 'kg', stone: 'stone', N: 'N'};

export function loadDisplay(forceNewtons, unit = 'lbf') {
  if (!Object.hasOwn(loadUnitFactors, unit)) unit = 'lbf';
  const magnitude = forceNewtons / loadUnitFactors[unit];
  return {unit, magnitude, label: `${formatQuantity(magnitude)} ${loadUnitLabels[unit]}`};
}

export function weightExplanation(forceNewtons, unit) {
  if (!(forceNewtons > 0) || !Number.isFinite(forceNewtons)) return 'Enter a positive load.';
  const equivalent = loadDisplay(forceNewtons, unit === 'kg' ? 'lbf' : 'kg');
  return `Like hanging ${equivalent.label} from the part.`;
}

export function movementLabel(scale) {
  if(scale===1)return 'Movement at actual scale · 1×';
  return `Movement ${scale<1?'reduced':'exaggerated'} ${formatQuantity(scale)}× · visual only`;
}

export function changeLabel(current, previous) {
  if (current === previous) return '0%';
  if (previous === 0) return 'from zero';
  const percent = Math.abs((current - previous) / previous * 100);
  if (percent < 0.1) return current > previous ? '↑ <0.1%' : '↓ <0.1%';
  if (current > 0 && current < previous && percent >= 99.95) return '↓ >99.9%';
  const amount = percent.toLocaleString('en-US', {maximumFractionDigits:1});
  return (current > previous ? '+' : '−') + amount + '%';
}
