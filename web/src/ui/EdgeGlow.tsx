import type { CSSProperties } from "react";
import { bloomWidth, centerTransparency, lineWidth, longestLight, shortestLight } from "./edgeLight";
import { TravellingEdgeLight } from "./TravellingEdgeLight";

// 縁の1周を 100（SVG の pathLength）として数える。
const edgeLength = 100;
// 縁の全体をうっすら色づける線の濃さ。光の無い所でも、作業中の枠だと分かるようにする。
const ringOpacity = 0.3;

type LightStroke = { length: number; opacity: number };

// lightStrokes は、1周だけの光を作る線を長い順に返す。中心をそろえた長さの違う線を重ねるので、中心ほど濃く、
// 前後へなだらかに薄くなる。線を増やすほど、濃さの段が見えなくなる。
function lightStrokes(count: number): LightStroke[] {
  const opacity = 1 - Math.pow(centerTransparency, 1 / count);
  return Array.from({ length: count }, (_, step) => ({
    length: longestLight - (step * (longestLight - shortestLight)) / (count - 1),
    opacity,
  }));
}

// 細い線は段が見えやすいので多く重ね、ぼかすにじみは少なくて足りる。
const lineStrokes = lightStrokes(28);
const bloomStrokes = lightStrokes(14);

// edgeRadius は、光がなぞる縁の角丸である。.sshc-edge-glow が枠線の真ん中に合わせて 0.5px 外へ出ているので、
// 親の角丸より 0.5px 小さい。
function edgeRadius(radius: number): number {
  return Math.max(0, radius - 0.5);
}

// EdgeGlow は、部品の縁に沿って動く光である。プログラムが作業していることを、回る輪の代わりに知らせる。
// 置く部品（親）は position: relative で、1px の枠線を持つこと。光は枠線の上に重なる。radius は親の角丸（px）。
// play が travel なら置いているあいだ回り続け、once なら1周だけ光って消える（もう一度光らせるときは key を変えて
// 置き直す）。色はさし色で、見た目だけなので、読み上げには出さない。
//
// 回り続ける光は、合成だけで動く粒で描く（TravellingEdgeLight）。1周だけの光は、縁の長い部品（チャットの入力欄）に
// 置くので粒にすると数が多く、光るのは短いあいだなので、線を重ねた SVG を index.css の .sshc-edge-glow で動かす。
export function EdgeGlow({ radius, play }: { radius: number; play: "travel" | "once" }) {
  return (
    <span aria-hidden="true" className="sshc-edge-glow" data-play={play}>
      {play === "travel" ? <TravellingEdgeLight radius={edgeRadius(radius)} /> : (
        <svg className="sshc-edge-glow-bloom">
          {bloomStrokes.map((stroke) => <LightRect key={stroke.length} radius={radius} width={bloomWidth} stroke={stroke} />)}
        </svg>
      )}
      <svg>
        <EdgeRect radius={radius} strokeWidth={1} strokeOpacity={ringOpacity} />
        {play === "once" ? lineStrokes.map((stroke) => <LightRect key={stroke.length} radius={radius} width={lineWidth} stroke={stroke} />) : null}
      </svg>
    </span>
  );
}

// EdgeRect は、親の縁をなぞる線である。
function EdgeRect({ radius, ...stroke }: { radius: number; strokeWidth: number; strokeOpacity: number; strokeDasharray?: string; style?: CSSProperties; className?: string }) {
  return <rect width="100%" height="100%" rx={edgeRadius(radius)} pathLength={edgeLength} {...stroke} />;
}

// LightRect は、光を作る線の1本である。短い線ほど前へずらして、中心をそろえる。
function LightRect({ radius, width, stroke }: { radius: number; width: number; stroke: LightStroke }) {
  return (
    <EdgeRect
      radius={radius}
      className="sshc-edge-glow-light"
      strokeWidth={width}
      strokeOpacity={stroke.opacity}
      strokeDasharray={`${stroke.length} ${edgeLength - stroke.length}`}
      style={{ "--edge-glow-from": `${(stroke.length - longestLight) / 2}px` } as CSSProperties}
    />
  );
}
