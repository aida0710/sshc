import type { Problem } from "../api/client";
import { workspaceRefusalMessages } from "../api/workspaceRefusals";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { maxAliasLength } from "../rules/generated";
import { describeBlockers } from "./blockerMessage";

// refusalKeys は、設定と接続先の保存が断られたときの code の文である。engine が足した code に文が無いと、Go の
// TestEverySaveRefusalHasWordingOnTheScreen が見つける。
const refusalKeys: Record<string, MessageKey> = {
  ...workspaceRefusalMessages,
  alias_already_declared: "refusal.alias_already_declared",
  alias_unresolvable: "refusal.alias_unresolvable",
  authentication_routes_changed: "refusal.authentication_routes_changed",
  changed_after_deletion: "deletionUndo.changedAfterDeletion",
  config_conflict: "preview.conflictError",
  config_graph_error: "preview.graphError",
  connection_changed: "refusal.connection_changed",
  connection_destination_exists: "conn.createDestinationExists",
  connection_field_complex: "refusal.connection_field_complex",
  connection_no_change: "refusal.connection_no_change",
  destination_exists: "refusal.destination_exists",
  directory_not_empty: "refusal.directory_not_empty",
  entry_file_protected: "refusal.entry_file_protected",
  external_change: "refusal.external_change",
  file_too_large: "refusal.file_too_large",
  group_exists: "refusal.group_exists",
  group_file_exists: "refusal.group_file_exists",
  group_is_declared: "refusal.group_is_declared",
  group_not_declared: "refusal.group_not_declared",
  include_path_in_connections: "refusal.include_path_in_connections",
  include_path_not_literal: "refusal.include_path_not_literal",
  internal_error: "refusal.internal_error",
  jump_depth_exceeded: "refusal.jump_depth_exceeded",
  metadata_changed: "refusal.metadata_changed",
  not_a_directory: "refusal.not_a_directory",
  not_found: "refusal.not_found",
  recovery_refused: "refusal.recovery_refused",
  recovery_storage_full: "refusal.recovery_storage_full",
  recovery_storage_io_failed: "refusal.recovery_storage_io_failed",
  recovery_storage_permission_denied: "refusal.recovery_storage_permission_denied",
  recovery_storage_read_only: "refusal.recovery_storage_read_only",
  recovery_target_changed: "refusal.recovery_target_changed",
  recovery_vault_unopenable: "refusal.recovery_vault_unopenable",
  region_damaged: "refusal.region_damaged",
  undo_unavailable: "deletionUndo.unavailable",
  ungrouped_alias_exists: "refusal.ungrouped_alias_exists",
  unincluded_file_not_found: "refusal.unincluded_file_not_found",
  vault_conflict: "refusal.external_change",
  vault_locked: "refusal.vault_locked",
  vpn_profile_unknown: "refusal.vpn_profile_unknown",
  // 次は、基本のタブが欄の下にも理由を出す。ここでは、直す場所が欄にあることを言う。
  connection_hostname_invalid: "refusal.see_fields",
  connection_port_invalid: "refusal.see_fields",
  connection_user_invalid: "refusal.see_fields",
  credential_already_exists: "refusal.see_fields",
  identity_file_invalid: "refusal.see_fields",
  password_ineligible: "refusal.see_fields",
  password_missing: "refusal.see_fields",
  proxy_jump_invalid: "refusal.see_fields",
  unknown_credential: "refusal.see_fields",
  wrong_passphrase: "refusal.see_fields",
};

// reasonKeys は、invalid_edit・invalid_request・path_not_editable のうち、入力を直せば通るものの文である（engine の
// saveRefusalReasons）。
const reasonKeys: Record<string, MessageKey> = {
  alias_invalid: "refusal.alias_invalid",
  alias_reserved: "refusal.alias_reserved",
  block_header: "refusal.block_header",
  block_structure: "refusal.block_structure",
  group_name_invalid: "refusal.group_name_invalid",
  group_self_nesting: "refusal.group_self_nesting",
  keyword_invalid: "refusal.keyword_invalid",
  keyword_structural: "refusal.keyword_structural",
  path_invalid: "refusal.path_invalid",
  path_not_configuration: "refusal.path_not_configuration",
  path_parent_not_directory: "refusal.path_parent_not_directory",
  path_too_long: "refusal.path_too_long",
  value_unquotable: "refusal.value_unquotable",
};

// saveProblemMessage は、設定の保存が断られた理由をユーザー向けの文にする。
export function saveProblemMessage(problem: Problem, t: Translate): string {
  switch (problem.code) {
    case "config_syntax_error":
      return t("preview.syntaxError", {
        path: problem.path ?? t("preview.theFile"),
        line: problem.line ?? 0,
        column: problem.column ?? 0,
      });
    case "forward_port_repeated":
      return problem.line === undefined
        ? t("refusal.forward_port_repeated", { port: problem.detail ?? "" })
        : t("refusal.forward_port_repeated_at", { port: problem.detail ?? "", line: problem.line, keyword: problem.directive ?? "" });
    case "group_blocked":
      return t("refusal.group_blocked", { reasons: describeBlockers(problem.blockers ?? [], t) });
    case "invalid_edit":
    case "invalid_request":
      // count を入れるのは、接続名を使用できない文（refusal.alias_invalid）だけである。
      return t(reasonKeys[problem.reason ?? ""] ?? "refusal.invalid_edit", { count: maxAliasLength });
    case "region_include_exists":
      return t("refusal.region_include_exists", { line: problem.line ?? 0 });
    case "path_not_editable":
      return t(reasonKeys[problem.reason ?? ""] ?? "refusal.path_not_editable");
    default:
      return problem.code in refusalKeys
        ? t(refusalKeys[problem.code]!, { detail: problem.detail ?? "" })
        : t("preview.rejected");
  }
}
