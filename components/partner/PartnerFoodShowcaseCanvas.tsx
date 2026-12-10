"use client";

import type { CSSProperties } from "react";
import Image from "next/image";

type MotionLayer = "fall" | "rise" | "sway";
type DepthTier = "foreground" | "midground" | "background";

interface FoodShowcaseItem {
  id: string;
  src: string;
  motion: MotionLayer;
  spin?: "cw" | "ccw" | "none";
  depth: DepthTier;
  /** Strictly positioned in peripheral flanks/corners so food NEVER overlaps the login form */
  positionClass: string;
  /** Responsive visibility tier: mobile shows 4 corner accents; tablet 6; desktop all 10 */
  visibilityClass: string;
  sizeClass: string;
  /** Static top position used for sway items and prefers-reduced-motion fallback */
  staticTop: string;
  durationSec: number;
  delaySec: number;
  spinDurationSec?: number;
  restOpacity: number;
  priority?: boolean;
}

/**
 * Mobile-only (< md) compact outer-edge food showcase:
 * - 1 downward-drifting plate hugging far-left edge (fall)
 * - 1 upward-rising plate hugging far-right edge (rise)
 * - 2 gentle outer bottom corner accents (sway)
 * All remain strictly behind the opaque z-30 login card so zero food overlaps inputs or buttons.
 */
const MOBILE_CORNER_ITEMS: readonly FoodShowcaseItem[] = [
  {
    id: "mobile-halwa-fall-left",
    src: "/images/partner-login/madugula-halwa-cubes.webp",
    motion: "fall",
    spin: "cw",
    depth: "midground",
    positionClass: "top-0 -left-6",
    visibilityClass: "block md:hidden",
    sizeClass: "h-12 w-12",
    staticTop: "56px",
    durationSec: 20,
    delaySec: -5,
    spinDurationSec: 46,
    restOpacity: 0.72,
    priority: true,
  },
  {
    id: "mobile-sweets-rise-right",
    src: "/images/partner-login/kaju-katli-laddu-platter.webp",
    motion: "rise",
    spin: "ccw",
    depth: "midground",
    positionClass: "top-0 -right-6",
    visibilityClass: "block md:hidden",
    sizeClass: "h-12 w-12",
    staticTop: "68%",
    durationSec: 24,
    delaySec: -12,
    spinDurationSec: 52,
    restOpacity: 0.72,
    priority: true,
  },
  {
    id: "mobile-giftbox-bottom-left",
    src: "/images/partner-login/festive-sweets-gift-box.webp",
    motion: "sway",
    spin: "none",
    depth: "midground",
    positionClass: "bottom-2 -left-5",
    visibilityClass: "block md:hidden",
    sizeClass: "h-12 w-12",
    staticTop: "86%",
    durationSec: 17,
    delaySec: -4,
    restOpacity: 0.68,
  },
  {
    id: "mobile-dryfruits-bottom-right",
    src: "/images/partner-login/royal-dry-fruits-bowl.webp",
    motion: "sway",
    spin: "cw",
    depth: "midground",
    positionClass: "bottom-2 -right-5",
    visibilityClass: "block md:hidden",
    sizeClass: "h-12 w-12",
    staticTop: "86%",
    durationSec: 21,
    delaySec: -10,
    spinDurationSec: 54,
    restOpacity: 0.68,
  },
];

/**
 * Tablet & Desktop (md+) 5-layer immersive peripheral food showcase:
 * - Layer 1: Top-to-Bottom drift (`fall`) at distinct smooth speeds (18s, 23s, 31s)
 * - Layer 2: Bottom-to-Top rise (`rise`) at distinct smooth speeds (17s, 21s, 29s)
 * - Layer 3: Gentle sideways floating (`sway`)
 * - Layer 4: Slow natural plate rotation (`cw` / `ccw`)
 * - Layer 5: Foreground / Midground / Background depth tiers (size, opacity, lighting)
 * All lanes stay in outer left/right flanks strictly clear of the centered max-w-[440px] login card.
 */
const DESKTOP_SHOWCASE_ITEMS: readonly FoodShowcaseItem[] = [
  // LAYER 1 — TOP TO BOTTOM (continuous downward drift at 3 distinct speeds)
  {
    id: "madugula-halwa-foreground-left",
    src: "/images/partner-login/madugula-halwa-cubes.webp",
    motion: "fall",
    spin: "cw",
    depth: "foreground",
    positionClass: "top-0 left-2 lg:left-4 xl:left-7 2xl:left-12",
    visibilityClass: "hidden md:block",
    sizeClass: "h-20 w-20 lg:h-28 lg:w-28 xl:h-32 xl:w-32 2xl:h-36 2xl:w-36",
    staticTop: "14%",
    durationSec: 18,
    delaySec: -5,
    spinDurationSec: 46,
    restOpacity: 0.94,
    priority: true,
  },
  {
    id: "kaju-katli-platter-right",
    src: "/images/partner-login/kaju-katli-laddu-platter.webp",
    motion: "fall",
    spin: "ccw",
    depth: "foreground",
    positionClass: "top-0 right-2 lg:right-4 xl:right-7 2xl:right-12",
    visibilityClass: "hidden md:block",
    sizeClass: "h-20 w-20 lg:h-28 lg:w-28 xl:h-32 xl:w-32 2xl:h-36 2xl:w-36",
    staticTop: "16%",
    durationSec: 23,
    delaySec: -14,
    spinDurationSec: 54,
    restOpacity: 0.92,
    priority: true,
  },
  {
    id: "traditional-sweets-bg-left",
    src: "/images/heritage/indian-traditional-sweets.webp",
    motion: "fall",
    spin: "none",
    depth: "background",
    positionClass: "top-0 left-[14%] 2xl:left-[18%]",
    visibilityClass: "hidden xl:block",
    sizeClass: "h-18 w-18 2xl:h-22 2xl:w-22",
    staticTop: "26%",
    durationSec: 31,
    delaySec: -20,
    restOpacity: 0.44,
  },

  // LAYER 2 — BOTTOM TO TOP (continuous upward rise at 3 distinct speeds)
  {
    id: "andhra-murukku-rise-left",
    src: "/images/partner-login/andhra-murukku-mixture.webp",
    motion: "rise",
    spin: "ccw",
    depth: "midground",
    positionClass: "top-0 left-2 lg:left-[10%] xl:left-[12%] 2xl:left-[14%]",
    visibilityClass: "hidden md:block",
    sizeClass: "h-20 w-20 lg:h-24 lg:w-24 xl:h-28 xl:w-28 2xl:h-32 2xl:w-32",
    staticTop: "62%",
    durationSec: 21,
    delaySec: -9,
    spinDurationSec: 48,
    restOpacity: 0.86,
  },
  {
    id: "royal-dry-fruits-rise-right",
    src: "/images/partner-login/royal-dry-fruits-bowl.webp",
    motion: "rise",
    spin: "cw",
    depth: "midground",
    positionClass: "top-0 right-2 lg:right-[10%] xl:right-[12%] 2xl:right-[14%]",
    visibilityClass: "hidden md:block",
    sizeClass: "h-20 w-20 lg:h-24 lg:w-24 xl:h-28 xl:w-28 2xl:h-32 2xl:w-32",
    staticTop: "66%",
    durationSec: 17,
    delaySec: -11,
    spinDurationSec: 44,
    restOpacity: 0.88,
  },
  {
    id: "savouries-bg-right",
    src: "/images/heritage/snacks-and-savouries.webp",
    motion: "rise",
    spin: "none",
    depth: "background",
    positionClass: "top-0 right-[14%] 2xl:right-[18%]",
    visibilityClass: "hidden xl:block",
    sizeClass: "h-18 w-18 2xl:h-22 2xl:w-22",
    staticTop: "46%",
    durationSec: 29,
    delaySec: -4,
    restOpacity: 0.42,
  },

  // LAYER 3 — GENTLE SIDEWAYS FLOATING SWAY
  {
    id: "festive-gift-box-sway-bottom-left",
    src: "/images/partner-login/festive-sweets-gift-box.webp",
    motion: "sway",
    spin: "none",
    depth: "foreground",
    positionClass: "bottom-5 left-3 xl:left-8 2xl:left-16",
    visibilityClass: "hidden md:block",
    sizeClass: "h-20 w-20 lg:h-24 lg:w-24 xl:h-28 xl:w-28 2xl:h-32 2xl:w-32",
    staticTop: "74%",
    durationSec: 16,
    delaySec: -3,
    restOpacity: 0.92,
  },
  {
    id: "dry-fruits-sway-bottom-right",
    src: "/images/heritage/premium-dry-fruits.webp",
    motion: "sway",
    spin: "cw",
    depth: "midground",
    positionClass: "bottom-5 right-3 xl:right-8 2xl:right-16",
    visibilityClass: "hidden md:block",
    sizeClass: "h-20 w-20 lg:h-24 lg:w-24 xl:h-28 xl:w-28 2xl:h-30 2xl:w-30",
    staticTop: "76%",
    durationSec: 19,
    delaySec: -8,
    spinDurationSec: 54,
    restOpacity: 0.84,
  },
  {
    id: "halwa-gift-boxes-bg-mid-left",
    src: "/halwa-gift-boxes.webp",
    motion: "sway",
    spin: "none",
    depth: "background",
    positionClass: "top-[42%] left-[1%] 2xl:left-[9%]",
    visibilityClass: "hidden xl:block",
    sizeClass: "h-18 w-18 2xl:h-22 2xl:w-22",
    staticTop: "42%",
    durationSec: 22,
    delaySec: -14,
    restOpacity: 0.48,
  },
  {
    id: "festival-hampers-bg-mid-right",
    src: "/images/heritage/festival-gift-hampers.webp",
    motion: "sway",
    spin: "none",
    depth: "background",
    positionClass: "top-[38%] right-[1%] 2xl:right-[9%]",
    visibilityClass: "hidden xl:block",
    sizeClass: "h-18 w-18 2xl:h-22 2xl:w-22",
    staticTop: "38%",
    durationSec: 18,
    delaySec: -5,
    restOpacity: 0.46,
  },
];

const ALL_FOOD_ITEMS: readonly FoodShowcaseItem[] = [
  ...MOBILE_CORNER_ITEMS,
  ...DESKTOP_SHOWCASE_ITEMS,
];

const GOLD_PARTICLES = [
  { id: "p1", top: "14%", left: "12%", size: "h-1.5 w-1.5", duration: 7.5, delay: 0 },
  { id: "p2", top: "28%", left: "86%", size: "h-2 w-2", duration: 9.2, delay: -2.4 },
  { id: "p3", top: "52%", left: "8%", size: "h-1.5 w-1.5", duration: 8.4, delay: -4.1 },
  { id: "p4", top: "74%", left: "90%", size: "h-1.5 w-1.5", duration: 10.1, delay: -1.6 },
  { id: "p5", top: "82%", left: "18%", size: "h-2 w-2", duration: 8.8, delay: -5.3 },
  { id: "p6", top: "18%", left: "76%", size: "h-1 w-1", duration: 7.9, delay: -3.2 },
  { id: "p7", top: "64%", left: "82%", size: "h-1.5 w-1.5", duration: 9.6, delay: -6.1 },
] as const;

export default function PartnerFoodShowcaseCanvas() {
  return (
    <div
      aria-hidden="true"
      data-testid="partner-food-showcase"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Multi-layer Emerald, Forest Green & Warm Amber Ambient Base */}
      <div className="sf-partner-backdrop absolute inset-0" />

      {/* Subtle Heritage Indian Jaali Geometric Pattern */}
      <div className="sf-partner-jaali-pattern absolute inset-0 opacity-35" />

      {/* Warm Golden Spotlight Depth Behind Center Content */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 68% 58% at 50% 48%, rgba(244, 189, 69, 0.11) 0%, rgba(7, 41, 29, 0.28) 54%, rgba(2, 18, 12, 0.72) 100%)",
        }}
      />

      {/* Carefully Controlled Subtle Golden Ambient Light Particles */}
      {GOLD_PARTICLES.map((p) => (
        <span
          key={p.id}
          className={`sf-gold-glint absolute rounded-full bg-[#f4bd45] shadow-[0_0_12px_rgba(244,189,69,0.75)] ${p.size}`}
          style={
            {
              top: p.top,
              left: p.left,
              "--sf-duration": `${p.duration}s`,
              "--sf-delay": `${p.delay}s`,
            } as CSSProperties
          }
        />
      ))}

      {/* 5-Layer Realistic Floating Food Photography Showcase */}
      {ALL_FOOD_ITEMS.map((item) => {
        const motionClass =
          item.motion === "fall"
            ? "sf-food-fall"
            : item.motion === "rise"
              ? "sf-food-rise"
              : "sf-food-sway";

        const spinClass =
          item.spin === "cw"
            ? "sf-food-spin-cw"
            : item.spin === "ccw"
              ? "sf-food-spin-ccw"
              : "";

        const depthVisualClass =
          item.depth === "foreground"
            ? "border-[#f4bd45]/55 shadow-[0_22px_52px_rgba(0,0,0,0.52),0_0_28px_rgba(244,189,69,0.2)]"
            : item.depth === "midground"
              ? "border-[#e6b85c]/35 shadow-[0_16px_38px_rgba(0,0,0,0.44),0_0_18px_rgba(244,189,69,0.14)]"
              : "border-[#f4bd45]/20 blur-[0.8px] shadow-[0_10px_24px_rgba(0,0,0,0.35)]";

        return (
          <div
            key={item.id}
            data-food-item={item.id}
            data-motion-direction={item.motion}
            data-duration-sec={item.durationSec}
            className={`sf-partner-food-static-anchor absolute ${item.visibilityClass} ${item.positionClass} ${motionClass}`}
            style={
              {
                "--sf-duration": `${item.durationSec}s`,
                "--sf-delay": `${item.delaySec}s`,
                "--sf-rest-opacity": String(item.restOpacity),
                "--sf-static-top": item.staticTop,
                opacity: item.motion === "sway" ? item.restOpacity : undefined,
              } as CSSProperties
            }
          >
            <div
              className={`relative overflow-hidden rounded-full border bg-[#0d3324] ${item.sizeClass} ${depthVisualClass}`}
            >
              <div
                className={`relative h-full w-full ${spinClass}`}
                style={
                  item.spinDurationSec
                    ? ({
                        "--sf-spin-duration": `${item.spinDurationSec}s`,
                      } as CSSProperties)
                    : undefined
                }
              >
                <Image
                  src={item.src}
                  alt=""
                  fill
                  sizes="(max-width: 768px) 64px, (max-width: 1280px) 136px, 164px"
                  priority={Boolean(item.priority)}
                  loading={item.priority ? "eager" : "lazy"}
                  referrerPolicy="no-referrer"
                  className="object-cover"
                />
                <div className="absolute inset-0 rounded-full ring-1 ring-inset ring-white/15" />
              </div>
            </div>
          </div>
        );
      })}

      {/* Protective Soft Edge Vignette for Elevated Focal Contrast */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 50%, rgba(4, 24, 17, 0.22) 0%, rgba(3, 18, 12, 0.56) 100%)",
        }}
      />
    </div>
  );
}
