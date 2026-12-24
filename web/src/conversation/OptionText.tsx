import { hintText } from "../ui/form";

// OptionText は、Claude Code の問いの選択肢の文と、その下の小さな説明である。
export function OptionText({ label, description = "" }: { label: string; description?: string | undefined }) {
  return (
    <span className="min-w-0 break-words">
      {label}
      {description === "" ? null : <span className={`mt-0.5 block ${hintText}`}>{description}</span>}
    </span>
  );
}
