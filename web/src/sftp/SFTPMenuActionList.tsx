import { MenuItem } from "../ui/MenuItems";

export type SFTPMenuAction = {
  key: string;
  label: string;
  danger?: boolean;
  disabled?: boolean;
  run: () => void;
};

// SFTPMenuActionList は、SFTP のメニュー（MenuPanel）の項目を並べる。
export function SFTPMenuActionList({ actions }: { actions: SFTPMenuAction[] }) {
  return (
    <>
      {actions.map((action) => (
        <MenuItem key={action.key} tone={action.danger === true ? "danger" : undefined} disabled={action.disabled === true} onSelect={action.run}>
          {action.label}
        </MenuItem>
      ))}
    </>
  );
}
