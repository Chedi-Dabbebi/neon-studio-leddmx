export const clamp01 = value => Math.max(0, Math.min(1, value));

export function hexToRgb(hex) {
  const value = hex.replace("#", "");
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16)
  };
}

export function rgbToCss(rgb) {
  return `rgb(${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)})`;
}

function toLinearChannel(value) {
  const channel = clamp01(value / 255);
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function toSrgbChannel(value) {
  const channel = clamp01(value);
  return (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055) * 255;
}

export function mix(a, b, amount) {
  const t = clamp01(amount);
  return {
    r: toSrgbChannel(toLinearChannel(a.r) + (toLinearChannel(b.r) - toLinearChannel(a.r)) * t),
    g: toSrgbChannel(toLinearChannel(a.g) + (toLinearChannel(b.g) - toLinearChannel(a.g)) * t),
    b: toSrgbChannel(toLinearChannel(a.b) + (toLinearChannel(b.b) - toLinearChannel(a.b)) * t)
  };
}

function interpolatePalette(palette, position, cyclic) {
  if (!palette.length) return { r: 255, g: 255, b: 255 };
  if (palette.length === 1) return hexToRgb(palette[0]);

  const p = cyclic ? ((position % 1) + 1) % 1 : clamp01(position);
  const segments = cyclic ? palette.length : palette.length - 1;
  const scaled = p * segments;
  const index = Math.min(Math.floor(scaled), segments - 1);
  const t = scaled - index;
  const at = i => {
    if (cyclic) return palette[((i % palette.length) + palette.length) % palette.length];
    return palette[Math.max(0, Math.min(palette.length - 1, i))];
  };
  const colors = [at(index - 1), at(index), at(index + 1), at(index + 2)].map(hexToRgb);
  const t2 = t * t;
  const t3 = t2 * t;
  const channel = key => {
    const [p0, p1, p2, p3] = colors.map(color => toLinearChannel(color[key]));
    const d0 = p1 - p0;
    const d1 = p2 - p1;
    const d2 = p3 - p2;
    const tangent = (left, right) =>
      left * right <= 0 ? 0 : (2 * left * right) / (left + right);
    const m1 = tangent(d0, d1);
    const m2 = tangent(d1, d2);
    const value =
      (2 * t3 - 3 * t2 + 1) * p1 +
      (t3 - 2 * t2 + t) * m1 +
      (-2 * t3 + 3 * t2) * p2 +
      (t3 - t2) * m2;
    return toSrgbChannel(value);
  };
  return { r: channel("r"), g: channel("g"), b: channel("b") };
}

export function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360;
  s /= 100;
  l /= 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

export function paletteAt(palette, position) {
  return interpolatePalette(palette, position, true);
}

function paletteAcross(palette, position) {
  return interpolatePalette(palette, position, false);
}

export function evaluatePattern(pattern, timeSeconds) {
  const palette = pattern.palette?.length ? pattern.palette : ["#8b5cf6"];
  const speed = clamp01(Number(pattern.speed ?? 50) / 100);
  const phase = timeSeconds * (0.04 + speed * 0.32);
  const intensity = clamp01(Number(pattern.intensity ?? 100) / 100);
  let rgb;

  switch (pattern.type) {
    case "breathe": {
      const base = paletteAt(palette, timeSeconds * (0.025 + speed * 0.12));
      const wave = (Math.sin(timeSeconds * (0.25 + speed * 1.0) * Math.PI * 2 - Math.PI / 2) + 1) / 2;
      rgb = mix({ r: 0, g: 0, b: 0 }, base, 0.12 + wave * 0.88);
      break;
    }
    case "pulse": {
      const on = Math.sin(timeSeconds * (3 + speed * 9)) > -0.15;
      rgb = on ? paletteAt(palette, timeSeconds * (0.03 + speed * 0.12)) : { r: 0, g: 0, b: 0 };
      break;
    }
    case "chase": {
      const direction = pattern.direction === -1 ? -1 : 1;
      rgb = paletteAt(palette, phase * direction);
      break;
    }
    case "gradient": {
      const sweep = (Math.sin(phase * Math.PI * 2 - Math.PI / 2) + 1) / 2;
      rgb = paletteAcross(palette, sweep);
      break;
    }
    case "rainbow": {
      rgb = hslToRgb((timeSeconds * (8 + speed * 42)) % 360, 100, 58);
      break;
    }
    case "comet": {
      const wave = (Math.sin(timeSeconds * (0.7 + speed * 2.2) * Math.PI * 2 - Math.PI / 2) + 1) / 2;
      const base = paletteAt(palette, timeSeconds * (0.03 + speed * 0.08));
      rgb = mix({ r: 0, g: 0, b: 0 }, base, wave);
      break;
    }
    case "strobe": {
      const on = Math.sin(timeSeconds * (6 + speed * 22)) > 0;
      rgb = on ? paletteAt(palette, timeSeconds * (0.03 + speed * 0.12)) : { r: 0, g: 0, b: 0 };
      break;
    }
    case "sparkle": {
      const seed = Math.floor(timeSeconds * (4 + speed * 18));
      const noise = ((seed * 1103515245 + 12345) >>> 16) % 100;
      rgb = noise > 35
        ? paletteAt(palette, noise / 100)
        : { r: 0, g: 0, b: 0 };
      break;
    }
    case "candle": {
      const jitter = Math.sin(timeSeconds * 5.7) * 0.035 + Math.sin(timeSeconds * 12.1) * 0.025;
      const base = paletteAt(palette, timeSeconds * (0.025 + speed * 0.05));
      rgb = mix(base, { r: 255, g: 220, b: 145 }, 0.12 + jitter);
      break;
    }
    case "aurora": {
      const slow = (Math.sin(timeSeconds * (0.06 + speed * 0.16) * Math.PI * 2) + 1) / 2;
      const drift = (Math.sin(timeSeconds * (0.035 + speed * 0.09) * Math.PI * 2 + 1.8) + 1) / 2;
      rgb = paletteAcross(palette, slow * 0.68 + drift * 0.32);
      break;
    }
    case "ember": {
      const drift = paletteAt(palette, timeSeconds * (0.02 + speed * 0.07));
      const flicker = 0.78 + Math.sin(timeSeconds * 5.3) * 0.09 + Math.sin(timeSeconds * 11.7) * 0.05;
      rgb = mix({ r: 0, g: 0, b: 0 }, drift, flicker);
      break;
    }
    default:
      rgb = hexToRgb(palette[0]);
  }

  if (pattern.mode === "flash" && pattern.beat) {
    rgb = pattern.beat > 0.72 ? rgb : { r: 0, g: 0, b: 0 };
  }

  return mix({ r: 0, g: 0, b: 0 }, rgb, intensity);
}
