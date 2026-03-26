// Y2K variants
import designY2k from "@/assets/design-y2k.jpg";
import y2kButterfly from "@/assets/y2k-butterfly.jpg";
import y2kRhinestones from "@/assets/y2k-rhinestones.jpg";
import y2kHolographic from "@/assets/y2k-holographic.jpg";
import y2kRetroChrome from "@/assets/y2k-retro-chrome.jpg";

// Cat Eye variants
import designCatEye from "@/assets/design-cat-eye.jpg";
import cateyeMidnightBlue from "@/assets/cateye-midnight-blue.jpg";
import cateyeEmerald from "@/assets/cateye-emerald.jpg";

// French variants
import designFrench from "@/assets/design-french.jpg";
import frenchColouredTips from "@/assets/french-coloured-tips.jpg";
import frenchDouble from "@/assets/french-double.jpg";
import frenchGlazedDonut from "@/assets/french-glazed-donut.jpg";

// Floral variants
import designFloral from "@/assets/design-floral.jpg";
import floral3dFlower from "@/assets/floral-3d-flower.jpg";
import floralPressed from "@/assets/floral-pressed.jpg";
import floralVine from "@/assets/floral-vine.jpg";
import floralCherryBlossom from "@/assets/floral-cherry-blossom.jpg";
import floralDaisy from "@/assets/floral-daisy.jpg";

// Dark & Edgy variants
import designDarkEdgy from "@/assets/design-dark-edgy.jpg";
import darkBlackMatte from "@/assets/dark-black-matte.jpg";
import darkBloodRed from "@/assets/dark-blood-red.jpg";

// Chrome variants
import designChrome from "@/assets/design-chrome.jpg";
import chromeRoseGold from "@/assets/chrome-rose-gold.jpg";
import chromeLiquidSilver from "@/assets/chrome-liquid-silver.jpg";
import chromeHoloFoil from "@/assets/chrome-holo-foil.jpg";
import chromeCopper from "@/assets/chrome-copper.jpg";

// Abstract variants
import designAbstract from "@/assets/design-abstract.jpg";
import abstractBrush from "@/assets/abstract-brush.jpg";
import abstractColorBlock from "@/assets/abstract-color-block.jpg";
import abstractSwirl from "@/assets/abstract-swirl.jpg";
import abstractTortoiseshell from "@/assets/abstract-tortoiseshell.jpg";
import abstractSplatter from "@/assets/abstract-splatter.jpg";

// Marble variants
import designMarble from "@/assets/design-marble.jpg";
import marbleWhite from "@/assets/marble-white.jpg";
import marbleBlack from "@/assets/marble-black.jpg";
import marbleJade from "@/assets/marble-jade.jpg";
import marbleLapis from "@/assets/marble-lapis.jpg";
import marbleTerrazzo from "@/assets/marble-terrazzo.jpg";

// Neon variants
import designNeon from "@/assets/design-neon.jpg";
import neonPink from "@/assets/neon-pink.jpg";
import neonElectricBlue from "@/assets/neon-electric-blue.jpg";
import neonLime from "@/assets/neon-lime.jpg";
import neonOrange from "@/assets/neon-orange.jpg";
import neonUv from "@/assets/neon-uv.jpg";

// Minimal variants
import designMinimal from "@/assets/design-minimal.jpg";
import minimalDot from "@/assets/minimal-dot.jpg";
import minimalGlassSkin from "@/assets/minimal-glass-skin.jpg";

// Coastal variants
import designCoastal from "@/assets/design-coastal.jpg";
import coastalOcean from "@/assets/coastal-ocean.jpg";
import coastalSandy from "@/assets/coastal-sandy.jpg";
import coastalSeashell from "@/assets/coastal-seashell.jpg";
import coastalCoral from "@/assets/coastal-coral.jpg";
import coastalTiedye from "@/assets/coastal-tiedye.jpg";

// Seasonal variants
import designSeasonal from "@/assets/design-seasonal.jpg";
import seasonalSnowflake from "@/assets/seasonal-snowflake.jpg";
import seasonalPumpkin from "@/assets/seasonal-pumpkin.jpg";
import seasonalCherry from "@/assets/seasonal-cherry.jpg";
import seasonalStar from "@/assets/seasonal-star.jpg";

export interface DesignVariant {
  name: string;
  colorLabel: string;
  image: string;
}

export interface DesignFamily {
  slug: string;
  name: string;
  description: string;
  heroImage: string;
  variants: DesignVariant[];
}

export const designFamilies: DesignFamily[] = [
  {
    slug: "y2k",
    name: "Y2K",
    description: "Butterfly clips, rhinestones, pastel swirls, holographic, retro chrome.",
    heroImage: designY2k,
    variants: [
      { name: "Y2K — Butterfly Clips", colorLabel: "Butterfly Clips", image: y2kButterfly },
      { name: "Y2K — Rhinestones", colorLabel: "Rhinestones", image: y2kRhinestones },
      { name: "Y2K — Pastel Swirls", colorLabel: "Pastel Swirls", image: designY2k },
      { name: "Y2K — Holographic", colorLabel: "Holographic", image: y2kHolographic },
      { name: "Y2K — Retro Chrome", colorLabel: "Retro Chrome", image: y2kRetroChrome },
    ],
  },
  {
    slug: "cat-eye",
    name: "Cat Eye",
    description: "Magnetic gel effect, moody jewel tones, deep plum, midnight blue, emerald.",
    heroImage: designCatEye,
    variants: [
      { name: "Cat Eye — Deep Plum", colorLabel: "Deep Plum", image: designCatEye },
      { name: "Cat Eye — Midnight Blue", colorLabel: "Midnight Blue", image: cateyeMidnightBlue },
      { name: "Cat Eye — Emerald", colorLabel: "Emerald", image: cateyeEmerald },
      { name: "Cat Eye — Moody Jewel", colorLabel: "Moody Jewel", image: designCatEye },
    ],
  },
  {
    slug: "french-elevated",
    name: "French & Elevated French",
    description: "Classic white tip, coloured tips, double French, glazed donut, milky sheer.",
    heroImage: designFrench,
    variants: [
      { name: "French — Classic White Tip", colorLabel: "Classic White Tip", image: designFrench },
      { name: "French — Coloured Tips", colorLabel: "Coloured Tips", image: frenchColouredTips },
      { name: "French — Double French", colorLabel: "Double French", image: frenchDouble },
      { name: "French — Glazed Donut", colorLabel: "Glazed Donut", image: frenchGlazedDonut },
      { name: "French — Milky Sheer", colorLabel: "Milky Sheer", image: frenchDouble },
    ],
  },
  {
    slug: "floral-botanical",
    name: "Floral & Botanical",
    description: "3D flower, pressed flower, vine detail, cherry blossom, daisy.",
    heroImage: designFloral,
    variants: [
      { name: "Floral — 3D Flower", colorLabel: "3D Flower", image: floral3dFlower },
      { name: "Floral — Pressed Flower", colorLabel: "Pressed Flower", image: floralPressed },
      { name: "Floral — Vine Detail", colorLabel: "Vine Detail", image: floralVine },
      { name: "Floral — Cherry Blossom", colorLabel: "Cherry Blossom", image: floralCherryBlossom },
      { name: "Floral — Daisy", colorLabel: "Daisy", image: floralDaisy },
    ],
  },
  {
    slug: "dark-edgy",
    name: "Dark & Edgy",
    description: "Black matte, gothic lace, drip effect, blood red, onyx chrome.",
    heroImage: designDarkEdgy,
    variants: [
      { name: "Dark & Edgy — Black Matte", colorLabel: "Black Matte", image: darkBlackMatte },
      { name: "Dark & Edgy — Gothic Lace", colorLabel: "Gothic Lace", image: designDarkEdgy },
      { name: "Dark & Edgy — Drip Effect", colorLabel: "Drip Effect", image: designDarkEdgy },
      { name: "Dark & Edgy — Blood Red", colorLabel: "Blood Red", image: darkBloodRed },
      { name: "Dark & Edgy — Onyx Chrome", colorLabel: "Onyx Chrome", image: darkBlackMatte },
    ],
  },
  {
    slug: "chrome-metallic",
    name: "Chrome & Metallic",
    description: "Mirror chrome, rose gold, liquid silver, holographic foil, copper.",
    heroImage: designChrome,
    variants: [
      { name: "Chrome — Mirror Chrome", colorLabel: "Mirror Chrome", image: designChrome },
      { name: "Chrome — Rose Gold", colorLabel: "Rose Gold", image: chromeRoseGold },
      { name: "Chrome — Liquid Silver", colorLabel: "Liquid Silver", image: chromeLiquidSilver },
      { name: "Chrome — Holographic Foil", colorLabel: "Holographic Foil", image: chromeHoloFoil },
      { name: "Chrome — Copper", colorLabel: "Copper", image: chromeCopper },
    ],
  },
  {
    slug: "abstract-artsy",
    name: "Abstract & Artsy",
    description: "Brush strokes, colour block, swirl, tortoiseshell, paint splatter.",
    heroImage: designAbstract,
    variants: [
      { name: "Abstract — Brush Strokes", colorLabel: "Brush Strokes", image: abstractBrush },
      { name: "Abstract — Colour Block", colorLabel: "Colour Block", image: abstractColorBlock },
      { name: "Abstract — Swirl", colorLabel: "Swirl", image: abstractSwirl },
      { name: "Abstract — Tortoiseshell", colorLabel: "Tortoiseshell", image: abstractTortoiseshell },
      { name: "Abstract — Paint Splatter", colorLabel: "Paint Splatter", image: abstractSplatter },
    ],
  },
  {
    slug: "marble-stone",
    name: "Marble & Stone",
    description: "White marble, black marble, jade, lapis, terrazzo.",
    heroImage: marbleWhite,
    variants: [
      { name: "Marble — White Marble", colorLabel: "White Marble", image: marbleWhite },
      { name: "Marble — Black Marble", colorLabel: "Black Marble", image: marbleBlack },
      { name: "Marble — Jade", colorLabel: "Jade", image: marbleJade },
      { name: "Marble — Lapis", colorLabel: "Lapis", image: marbleLapis },
      { name: "Marble — Terrazzo", colorLabel: "Terrazzo", image: marbleTerrazzo },
    ],
  },
  {
    slug: "neon-bright",
    name: "Neon & Bright",
    description: "Neon pink, electric blue, lime green, orange crush, UV reactive.",
    heroImage: designNeon,
    variants: [
      { name: "Neon — Neon Pink", colorLabel: "Neon Pink", image: neonPink },
      { name: "Neon — Electric Blue", colorLabel: "Electric Blue", image: neonElectricBlue },
      { name: "Neon — Lime Green", colorLabel: "Lime Green", image: neonLime },
      { name: "Neon — Orange Crush", colorLabel: "Orange Crush", image: neonOrange },
      { name: "Neon — UV Reactive", colorLabel: "UV Reactive", image: neonUv },
    ],
  },
  {
    slug: "minimal-clean",
    name: "Minimal & Clean",
    description: "Nude sheer, single line, dot detail, baby pink, glass skin.",
    heroImage: designMinimal,
    variants: [
      { name: "Minimal — Nude Sheer", colorLabel: "Nude Sheer", image: designMinimal },
      { name: "Minimal — Single Line", colorLabel: "Single Line", image: designMinimal },
      { name: "Minimal — Dot Detail", colorLabel: "Dot Detail", image: minimalDot },
      { name: "Minimal — Baby Pink", colorLabel: "Baby Pink", image: designMinimal },
      { name: "Minimal — Glass Skin", colorLabel: "Glass Skin", image: minimalGlassSkin },
    ],
  },
  {
    slug: "coastal-boho",
    name: "Coastal & Boho",
    description: "Ocean swirl, sandy nude, seashell, coral reef, tie dye.",
    heroImage: designCoastal,
    variants: [
      { name: "Coastal — Ocean Swirl", colorLabel: "Ocean Swirl", image: coastalOcean },
      { name: "Coastal — Sandy Nude", colorLabel: "Sandy Nude", image: coastalSandy },
      { name: "Coastal — Seashell", colorLabel: "Seashell", image: coastalSeashell },
      { name: "Coastal — Coral Reef", colorLabel: "Coral Reef", image: coastalCoral },
      { name: "Coastal — Tie Dye", colorLabel: "Tie Dye", image: coastalTiedye },
    ],
  },
  {
    slug: "seasonal-holiday",
    name: "Seasonal & Holiday",
    description: "Snowflake, pumpkin spice, cherry, Valentine heart, star.",
    heroImage: designSeasonal,
    variants: [
      { name: "Seasonal — Snowflake", colorLabel: "Snowflake", image: seasonalSnowflake },
      { name: "Seasonal — Pumpkin Spice", colorLabel: "Pumpkin Spice", image: seasonalPumpkin },
      { name: "Seasonal — Cherry", colorLabel: "Cherry", image: seasonalCherry },
      { name: "Seasonal — Valentine Heart", colorLabel: "Valentine Heart", image: designSeasonal },
      { name: "Seasonal — Star", colorLabel: "Star", image: seasonalStar },
    ],
  },
];

export const getDesignFamily = (slug: string) =>
  designFamilies.find((f) => f.slug === slug);
