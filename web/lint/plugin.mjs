import { idSpelling } from "./idSpelling.mjs";
import { noBareWait } from "./noBareWait.mjs";
import { noDeepImport } from "./noDeepImport.mjs";
import { noLiteralUiText } from "./noLiteralUiText.mjs";

// Oxlint に読ませる sshc の規則（.oxlintrc.json の jsPlugins）。規則ごとの理由は、それぞれのファイルにある。
export default {
  meta: { name: "sshc" },
  rules: { "id-spelling": idSpelling, "no-bare-wait": noBareWait, "no-deep-import": noDeepImport, "no-literal-ui-text": noLiteralUiText },
};
