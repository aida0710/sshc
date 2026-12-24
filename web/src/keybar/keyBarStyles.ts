// keyBarKeyGap draws a key narrower than the place to press it: the transparent border is the gap between two keys,
// and a finger that lands on it still presses a key.
export const keyBarKeyGap = "border-x-2 border-transparent bg-clip-padding";

// keyBarKeyWidth は、キーの幅を、その中の字（index.css の .sshc-key-letters）から測れるようにする。
export const keyBarKeyWidth = "@container min-w-0";
