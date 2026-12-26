/**
 * Generates the Android TV launcher banner and the app icons from inline SVG.
 *
 *   node scripts/gen-tv-assets.mjs
 *
 * Requires `sharp`, which is intentionally NOT a saved dependency — install it
 * on demand (`npm i --no-save sharp`) when regenerating art. Everything this
 * writes is committed, so a normal build never needs it.
 */
import sharp from "sharp";
import { mkdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const res = join(root, "android", "app", "src", "main", "res");

const INK = "#04120B";
const ACID = "#FFC800";
const WHITE = "#FFFFFF";

/**
 * The website's wordmark, "movway." in Inter Black, as outlines on a 1000-unit
 * em with the baseline at 0. Outlines, so the art comes out the same on a
 * machine that doesn't have the font.
 */
const WORD = "M50 0V-546H229L242 -398H228Q241 -454 267 -488Q292 -522 326 -537Q360 -553 397 -553Q456 -553 491 -515Q527 -477 549 -383H528Q542 -445 571 -483Q601 -520 639 -536Q677 -553 718 -553Q770 -553 810 -530Q849 -507 871 -466Q894 -424 894 -368V0H697V-318Q697 -354 679 -374Q661 -395 631 -395Q611 -395 596 -385Q581 -376 573 -359Q565 -342 565 -318V0H378V-318Q378 -354 360 -374Q342 -395 312 -395Q291 -395 276 -385Q262 -376 254 -359Q246 -342 246 -318V0ZM1196 10Q1107 10 1044 -26Q981 -61 947 -124Q914 -188 914 -271Q914 -355 947 -419Q981 -482 1044 -517Q1107 -553 1196 -553Q1285 -553 1348 -517Q1411 -482 1445 -419Q1478 -355 1478 -271Q1478 -188 1445 -124Q1411 -61 1348 -26Q1285 10 1196 10ZM1196 -137Q1222 -137 1240 -153Q1258 -169 1268 -199Q1278 -230 1278 -272Q1278 -315 1268 -345Q1258 -375 1240 -391Q1222 -406 1196 -406Q1170 -406 1152 -391Q1133 -375 1124 -345Q1114 -315 1114 -272Q1114 -230 1124 -199Q1133 -169 1152 -153Q1170 -137 1196 -137ZM1649 0 1454 -546H1660L1731 -297Q1747 -242 1759 -184Q1771 -126 1783 -59H1752Q1764 -126 1776 -184Q1787 -241 1802 -297L1871 -546H2074L1879 0ZM2176 0 2019 -546H2224L2256 -375Q2266 -316 2279 -251Q2292 -186 2301 -109H2283Q2295 -186 2310 -251Q2325 -317 2337 -375L2374 -546H2544L2578 -375Q2590 -316 2605 -251Q2621 -186 2632 -109H2615Q2624 -186 2635 -251Q2647 -316 2658 -375L2689 -546H2898L2739 0H2538L2486 -180Q2479 -206 2471 -243Q2464 -281 2456 -320Q2449 -359 2442 -387H2473Q2466 -359 2459 -320Q2452 -281 2445 -243Q2437 -206 2429 -180L2378 0ZM3039 9Q2987 9 2947 -9Q2906 -26 2884 -61Q2862 -96 2862 -150Q2862 -195 2877 -227Q2892 -259 2919 -279Q2947 -299 2983 -310Q3019 -321 3062 -324Q3108 -328 3135 -333Q3163 -337 3175 -347Q3188 -356 3188 -372V-374Q3188 -388 3180 -398Q3173 -408 3159 -413Q3145 -418 3126 -418Q3108 -418 3093 -413Q3077 -407 3067 -396Q3057 -386 3054 -369L2877 -387Q2885 -433 2915 -470Q2946 -508 2999 -530Q3052 -553 3129 -553Q3187 -553 3234 -539Q3281 -525 3315 -501Q3348 -477 3366 -444Q3384 -412 3384 -374V0H3200V-77H3197Q3180 -46 3157 -28Q3134 -9 3104 0Q3075 9 3039 9ZM3103 -115Q3125 -115 3145 -125Q3165 -134 3177 -151Q3190 -168 3190 -193V-238Q3182 -235 3173 -232Q3164 -229 3154 -227Q3144 -225 3134 -223Q3123 -221 3112 -219Q3089 -215 3074 -207Q3060 -199 3053 -188Q3046 -176 3046 -162Q3046 -147 3053 -136Q3061 -126 3073 -121Q3086 -115 3103 -115ZM3424 189 3467 50 3492 57Q3525 65 3548 61Q3572 58 3582 45Q3593 33 3587 16L3582 0L3380 -546H3586L3657 -297Q3672 -241 3681 -184Q3689 -127 3702 -59H3666Q3679 -127 3692 -184Q3705 -242 3722 -297L3801 -546H4004L3779 50Q3762 94 3734 130Q3705 166 3660 187Q3615 208 3546 208Q3512 208 3480 203Q3447 198 3424 189Z";
const WORD_DOT = "M4136 12Q4093 12 4064 -17Q4036 -45 4036 -87Q4036 -130 4064 -158Q4093 -187 4136 -187Q4179 -187 4208 -158Q4237 -130 4237 -87Q4237 -45 4208 -17Q4179 12 4136 12Z";
const WORD_BOX = { left: 50, right: 4237, top: -553, bottom: 208 };
const MARK = "M50 0V-546H229L242 -398H228Q241 -454 267 -488Q292 -522 326 -537Q360 -553 397 -553Q456 -553 491 -515Q527 -477 549 -383H528Q542 -445 571 -483Q601 -520 639 -536Q677 -553 718 -553Q770 -553 810 -530Q849 -507 871 -466Q894 -424 894 -368V0H697V-318Q697 -354 679 -374Q661 -395 631 -395Q611 -395 596 -385Q581 -376 573 -359Q565 -342 565 -318V0H378V-318Q378 -354 360 -374Q342 -395 312 -395Q291 -395 276 -385Q262 -376 254 -359Q246 -342 246 -318V0Z";
const MARK_DOT = "M1070 12Q1027 12 998 -17Q969 -45 969 -87Q969 -130 998 -158Q1027 -187 1070 -187Q1113 -187 1142 -158Q1170 -130 1170 -87Q1170 -45 1142 -17Q1113 12 1070 12Z";
const MARK_BOX = { left: 50, right: 1170, top: -553, bottom: 12 };

/** A set of outlines, `width` wide, centred on a point by its x-height. */
const place = (letters, dot, box, width, cx, cy) => {
  const scale = width / (box.right - box.left);
  const x = cx - ((box.left + box.right) / 2) * scale;
  const y = cy - (box.top / 2) * scale;
  return `<g transform="translate(${x} ${y}) scale(${scale})"><path d="${letters}" fill="${WHITE}"/><path d="${dot}" fill="${ACID}"/></g>`;
};

const glow = (cx, cy) => `<defs>
    <radialGradient id="g" cx="${cx}" cy="${cy}" r="75%">
      <stop offset="0%" stop-color="#1F7A4D" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#1F7A4D" stop-opacity="0"/>
    </radialGradient>
  </defs>`;

/** Google TV home-row banner. Spec is 320×180, xhdpi. */
const banner = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">
  ${glow("80%", "10%")}
  <rect width="320" height="180" fill="${INK}"/>
  <rect width="320" height="180" fill="url(#g)"/>
  ${place(WORD, WORD_DOT, WORD_BOX, 224, 160, 90)}
</svg>`;

/**
 * Launch splash. Capacitor ships a white plate with its own logo, which flashes
 * white on a TV before the app paints. This is the page's own background with
 * the wordmark in the middle, so the page arrives without a change of colour.
 */
const splash = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="${INK}"/>
  ${place(WORD, WORD_DOT, WORD_BOX, Math.min(w * 0.3, h * 0.6), w / 2, h / 2)}
</svg>`;

/** Adaptive-icon foreground: the "m." mark inside the 66% safe zone. */
const iconForeground = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108">
  ${place(MARK, MARK_DOT, MARK_BOX, 50, 54, 54)}
</svg>`;

/** The square icon for launchers that don't do adaptive ones. */
const iconFull = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 108 108">
  <rect width="108" height="108" fill="${INK}"/>
  ${place(MARK, MARK_DOT, MARK_BOX, 72, 54, 54)}
</svg>`;

const png = (svg, w, h) =>
  sharp(Buffer.from(svg)).resize(w, h, { fit: "fill" }).png({ compressionLevel: 9 }).toBuffer();

const write = (dir, name, buf) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), buf);
};

// ── Banner: drawable/ is the fallback, drawable-xhdpi is what TVs pick up ──
const bannerPng = await png(banner, 320, 180);
write(join(res, "drawable"), "tv_banner.png", bannerPng);
write(join(res, "drawable-xhdpi"), "tv_banner.png", bannerPng);

// ── Launcher icons ──
const DENSITIES = [
  ["mdpi", 48, 108],
  ["hdpi", 72, 162],
  ["xhdpi", 96, 216],
  ["xxhdpi", 144, 324],
  ["xxxhdpi", 192, 432],
];

for (const [density, legacy, adaptive] of DENSITIES) {
  const dir = join(res, `mipmap-${density}`);
  const full = await png(iconFull(legacy), legacy, legacy);
  write(dir, "ic_launcher.png", full);
  write(dir, "ic_launcher_round.png", full);
  write(dir, "ic_launcher_foreground.png", await png(iconForeground(adaptive), adaptive, adaptive));
}

// ── Splash screens: sizes match the Capacitor template they replace ──
const SPLASHES = [
  ["drawable", 480, 320],
  ["drawable-land-mdpi", 480, 320],
  ["drawable-land-hdpi", 800, 480],
  ["drawable-land-xhdpi", 1280, 720],
  ["drawable-land-xxhdpi", 1600, 960],
  ["drawable-land-xxxhdpi", 1920, 1280],
  ["drawable-port-mdpi", 320, 480],
  ["drawable-port-hdpi", 480, 800],
  ["drawable-port-xhdpi", 720, 1280],
  ["drawable-port-xxhdpi", 960, 1600],
  ["drawable-port-xxxhdpi", 1280, 1920],
];

for (const [dir, w, h] of SPLASHES) {
  write(join(res, dir), "splash.png", await png(splash(w, h), w, h));
}

console.log(
  `wrote tv_banner.png (320×180), launcher icons for 5 densities, and ${SPLASHES.length} splash screens`
);
