'use strict';
const ModelPreferences = (() => {
  const fields = ['mode', 'ratio', 'resolution', 'duration', 'outputs'];

  // Only manual changes overwrite a preference. Temporary model fallbacks
  // should be rendered by resolve() without feeding them back into remember().
  function remember(previous, settings, changedField) {
    const next = { options: { ...previous?.options } };
    for (const field of fields) {
      const value = !changedField || changedField === field ? settings?.[field] : undefined;
      const preference = value ?? previous?.[field];
      if (preference != null) next[field] = preference;
    }
    for (const [id, value] of Object.entries(settings?.options ?? {})) {
      if ((!changedField || id === changedField) && value != null) next.options[id] = value;
    }
    return next;
  }

  function nearest(values, target, measure = Number) {
    return values.reduce((best, value) =>
      Math.abs(measure(value) - target) < Math.abs(measure(best) - target) ? value : best,
      values[0]);
  }

  function height(label) {
    const value = String(label).toLowerCase();
    return value === '4k' ? 2160 : value === '2k' ? 1440 : parseInt(value, 10);
  }

  function resolve(preferred, model) {
    const prefs = preferred ?? {};
    const { modes, ratios, resolutions, durations, options } = model;
    const resolution = String(prefs.resolution ?? '').toLowerCase();
    const seconds = Number(prefs.duration);
    const copies = Number(prefs.outputs);
    const defaultRes = model.defaultResolution ?? (resolutions.includes('2k') ? '2k' : resolutions.at(-1));
    return {
      mode: modes.find(m => m.id === prefs.mode)?.id ?? modes[0]?.id,
      ratio: ratios.includes(prefs.ratio) ? prefs.ratio : model.defaultRatio ?? (ratios.includes('16:9') ? '16:9' : ratios[0]),
      resolution: resolutions.find(v=>String(v).toLowerCase()===resolution) ?? (
        Number.isFinite(height(resolution)) ? nearest(resolutions, height(resolution), height) : defaultRes),
      duration: durations.includes(seconds) ? seconds :
        nearest(durations.filter(s => s > 0), Number.isFinite(seconds) && seconds > 0 ? seconds : 5),
      outputs: (model.outputCounts ?? [1, 2, 3, 4]).includes(copies) ? copies : 1,
      options: Object.fromEntries(options.map(o => [o.id, prefs.options?.[o.id] ?? o.default]))
    };
  }

  return { remember, resolve };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ModelPreferences;
else window.ModelPreferences = ModelPreferences;
