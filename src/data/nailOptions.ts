import type { NailFinish, NailLength, NailShape } from "@/types/nails";
import shapeOval from "@/assets/shape-oval.png";
import shapeRound from "@/assets/shape-round.png";
import shapeSquare from "@/assets/shape-square.png";
import shapeSquoval from "@/assets/shape-squoval.png";
import shapeAlmond from "@/assets/shape-almond.png";
import shapeStilettoImg from "@/assets/shape-stiletto.png";
import shapeCoffin from "@/assets/shape-coffin.png";
import shapeBallerina from "@/assets/shape-ballerina.png";
import shapeLipstick from "@/assets/shape-lipstick.png";
import shapeFlare from "@/assets/shape-flare.png";

export const shapes: { id: NailShape; label: string; image: string }[] = [
  { id: "oval", label: "Oval", image: shapeOval },
  { id: "round", label: "Round", image: shapeRound },
  { id: "square", label: "Square", image: shapeSquare },
  { id: "squoval", label: "Squoval", image: shapeSquoval },
  { id: "almond", label: "Almond", image: shapeAlmond },
  { id: "stiletto", label: "Stiletto", image: shapeStilettoImg },
  { id: "coffin", label: "Coffin", image: shapeCoffin },
  { id: "ballerina", label: "Ballerina", image: shapeBallerina },
  { id: "lipstick", label: "Lipstick", image: shapeLipstick },
  { id: "flare", label: "Flare", image: shapeFlare },
];

export const lengths: { id: NailLength; label: string; hint: string }[] = [
  { id: "short", label: "Short", hint: "Just past the fingertip" },
  { id: "medium", label: "Medium", hint: "Everyday length" },
  { id: "long", label: "Long", hint: "Statement extension" },
];

export const finishes: { id: NailFinish; label: string; swatch: string }[] = [
  { id: "glossy", label: "Glossy", swatch: "linear-gradient(135deg,#f9d5dc 0%,#fff 45%,#f3b6c3 100%)" },
  { id: "matte", label: "Matte", swatch: "#d9a7b1" },
  { id: "chrome", label: "Chrome", swatch: "linear-gradient(135deg,#9a9a9a 0%,#f4f4f4 40%,#7d7d7d 60%,#e6e6e6 100%)" },
  { id: "cat-eye", label: "Cat eye", swatch: "linear-gradient(120deg,#1b1030 30%,#c9b6ff 50%,#1b1030 70%)" },
];

