import { useBackgroundImage, type BackgroundLibrary } from "./backgroundImage";

type BackgroundThumbnailProps = { name: string; imageLibrary: BackgroundLibrary; chosen: boolean; className?: string };

export function BackgroundThumbnail({ name, imageLibrary, chosen, className = "h-16 w-24 rounded-md" }: BackgroundThumbnailProps) {
  const url = useBackgroundImage(name, imageLibrary);
  if (url === "") return <div className={`${className} bg-control`} />;
  return <img src={url} alt={name} className={`${className} object-cover ${chosen ? "brightness-105" : ""}`} />;
}
