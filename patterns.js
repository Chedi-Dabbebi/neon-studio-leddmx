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

export function mix(a, b, amount) {
  const t = clamp01(amount);
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t
  };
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
  if (!palette.length) return { r: 255, g: 255, b: 255 };
  if (palette.length === 1) return hexToRgb(palette[0]);
  const p = ((position % 1) + 1) % 1 * palette.length;
  const index = Math.floor(p);
  const a = hexToRgb(palette[index % palette.length]);
  const b = hexToRgb(palette[(index + 1) % palette.length]);
  return mix(a, b, p - index);
}

export function evaluatePattern(pattern, timeSeconds) {
  const palette = pattern.palette?.length ? pattern.palette : ["#8b5cf6"];
  const speed = Number(pattern.speed ?? 50);
  const phase = timeSeconds * (0.15 + speed / 35);
  const intensity = clamp01(Number(pattern.intensity ?? 100) / 100);
  let rgb;

  switch (pattern.type) {
    case "breathe": {
      const wave = (Math.sin(phase * 1.7) + 1) / 2;
      const dark = mix({ r: 0, g: 0, b: 0 }, hexToRgb(palette[0]), 0.08 + wave * 0.92);
      rgb = dark;
      break;
    }
    case "pulse": {
      const on = ((Math.sin(phase * 3.2) + 1) / 2) > 0.38;
      rgb = on ? hexToRgb(palette[0]) : { r: 0, g: 0, b: 0 };
      break;
    }
    case "chase": {
      const direction = pattern.direction === -1 ? -1 : 1;
      rgb = paletteAt(palette, phase * direction);
      break;
    }
    case "gradient": {
      rgb = paletteAt(palette, phase);
      break;
    }
    case "rainbow": {
      rgb = hslToRgb((phase * 90) % 360, 100, 58);
      break;
    }
    case "comet": {
      const position = ((phase / 2) % 1);
      const wave = Math.abs(Math.sin(position * Math.PI * 2));
      const base = hexToRgb(palette[0]);
      rgb = mix({ r: 0, g: 0, b: 0 }, base, wave);
      break;
    }
    case "strobe": {
      const on = Math.sin(phase * 5) > 0;
      rgb = on ? hexToRgb(palette[0]) : { r: 0, g: 0, b: 0 };
      break;
    }
    case "sparkle": {
      const seed = Math.floor(timeSeconds * (8 + speed / 8));
      const noise = ((seed * 1103515245 + 12345) >>> 16) % 100;
      rgb = noise > 35
        ? mix(hexToRgb(palette[0]), hexToRgb(palette[1] || palette[0]), noise / 100)
        : { r: 0, g: 0, b: 0 };
      break;
    }
    case "candle": {
      const jitter = Math.sin(timeSeconds * 13.7) * 0.08 + Math.sin(timeSeconds * 27.1) * 0.04;
      rgb = mix(hexToRgb(palette[0]), { r: 255, g: 220, b: 120 }, 0.45 + jitter);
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
