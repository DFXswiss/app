// The shared components of DESIGN.md. A page imports them from here, which brings their styles. What
// they share with the wallet is in src/components/home/wallet/passkey-glass/blocks.tsx, so the wallet loads nothing of
// this folder.
import './design.css';

export { Button, IconButton } from './button';
export { Amount, Card, EmptyState, Rows } from './card';
export { CopyButton } from './copy-button';
export { TextArea, TextField } from './field';
export { Icon, ICONS } from './icon';
export { LoadingLine, PageLoading, Skeleton, Spinner } from './loading';
export { Badge, Notice } from './notice';
export { OverflowMenu, type MenuAction } from './overflow-menu';
export { Page, Section } from './page';
export { EntryRow, ListRow, ValueRow } from './row';
export { MAX_SEGMENTS, SegmentedChoice, SegmentedTabs } from './segmented';
export { Select, type SelectOption } from './select';
export { Saved, Setting } from './setting';
export { Sheet } from './sheet';
export { FilterBar, Pagination, TabLine } from './staff-list';
export { DataTable, type Column, type Sort } from './table';
export { CheckBox, SwitchRow } from './toggle';
export { FoldLine, Reveal, UnfoldingRow } from './unfolding';
