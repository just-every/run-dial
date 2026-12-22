// A policy aggregates a class across tools. Only an edition that already uses
// major currency units throughout that class can declare this representation.
export function validPolicyMeasures(measures, tools) {
 return measures !== null && typeof measures === 'object' && !Array.isArray(measures)
  && Object.keys(measures).length > 0 && Object.entries(measures).every(([cls, unit]) =>
   ['money', 'commitment'].includes(cls) && unit === 'major-millionths'
   && tools.some(tool => Array.isArray(tool?.classes) && tool.classes.includes(cls)));
}

export function validMeasure(surface, item) {
 const value = item.facts?.measure;
 if (surface.policyMeasures?.[item.class] !== 'major-millionths') return Number.isSafeInteger(value) && value >= 0;
 const currency = item.facts?.currency;
 if (typeof currency !== 'string' || !/^[A-Za-z]{3}$/.test(currency)) return false;
 // Validate the JSON number's canonical decimal, never a rounded product.
 // Below 2^33 adjacent millionths remain distinct and their count is safe.
 if (typeof value !== 'number' || !(value >= 0 && value < 2 ** 33)) return false;
 return /^\d+(?:\.\d{1,6})?$/.test(String(value));
}
