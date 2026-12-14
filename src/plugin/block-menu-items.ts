import { BlockType, type ConvertTo } from 'md-dragger/domain';
import { BLOCK_TYPE_ICONS } from '../shared/block-icons';
import { t, type I18nStrings } from './i18n';
import type { BlockStyleDefinition } from './block-styles';
import type { DragNDropSettings } from './settings-types';

const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;
type BuiltinOption = { id: string; target: ConvertTo; icon: string; labelKey: keyof I18nStrings; level?: number };
const BUILTIN_OPTIONS: Record<'heading' | 'list' | 'callout', BuiltinOption[]> = {
    heading: HEADING_LEVELS.map((level) => ({
        id: `heading-${level}`,
        target: { type: BlockType.Heading, level },
        icon: `heading-${level}`,
        labelKey: 'blockMenuHeading',
        level,
    })),
    list: [
        {
            id: 'list-unordered',
            target: { type: BlockType.ListItem, markerType: 'unordered' },
            labelKey: 'blockMenuBulletList',
            icon: 'list',
        },
        {
            id: 'list-ordered',
            target: { type: BlockType.ListItem, markerType: 'ordered' },
            labelKey: 'blockMenuNumberedList',
            icon: 'list-ordered',
        },
        {
            id: 'list-task',
            target: { type: BlockType.ListItem, markerType: 'task' },
            labelKey: 'blockMenuTaskList',
            icon: 'list-checks',
        },
    ],
    callout: [
        {
            id: 'callout-note',
            target: { template: '> [!note]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutNote',
            icon: 'pencil',
        },
        {
            id: 'callout-abstract',
            target: { template: '> [!abstract]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutAbstract',
            icon: 'clipboard-list',
        },
        {
            id: 'callout-info',
            target: { template: '> [!info]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutInfo',
            icon: 'info',
        },
        {
            id: 'callout-todo',
            target: { template: '> [!todo]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutTodo',
            icon: 'check-circle-2',
        },
        {
            id: 'callout-tip',
            target: { template: '> [!tip]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutTip',
            icon: 'lightbulb',
        },
        {
            id: 'callout-success',
            target: { template: '> [!success]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutSuccess',
            icon: 'check',
        },
        {
            id: 'callout-question',
            target: { template: '> [!question]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutQuestion',
            icon: 'help-circle',
        },
        {
            id: 'callout-warning',
            target: { template: '> [!warning]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutWarning',
            icon: 'alert-triangle',
        },
        {
            id: 'callout-failure',
            target: { template: '> [!failure]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutFailure',
            icon: 'x',
        },
        {
            id: 'callout-danger',
            target: { template: '> [!danger]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutDanger',
            icon: 'zap',
        },
        {
            id: 'callout-bug',
            target: { template: '> [!bug]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutBug',
            icon: 'bug',
        },
        {
            id: 'callout-example',
            target: { template: '> [!example]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutExample',
            icon: 'list',
        },
        {
            id: 'callout-quote',
            target: { template: '> [!quote]\n${content}', linePrefix: '> ' },
            labelKey: 'blockMenuCalloutQuote',
            icon: 'quote',
        },
    ],
};
export type BlockMenuActionId = 'copy-link' | 'copy' | 'cut' | 'delete';
export type BlockMenuActionDefinition = {
    icon: string;
    labelKey: keyof I18nStrings;
    failureKey: keyof I18nStrings;
    settingKey: keyof Pick<
        DragNDropSettings,
        'enableActionCopyLink' | 'enableActionCopy' | 'enableActionCut' | 'enableActionDelete'
    >;
    warning?: boolean;
};

export const BLOCK_MENU_ACTIONS: Record<BlockMenuActionId, BlockMenuActionDefinition> = {
    'copy-link': {
        icon: 'link',
        labelKey: 'blockMenuCopyLink',
        failureKey: 'blockMenuCopyLinkFailed',
        settingKey: 'enableActionCopyLink',
    },
    copy: {
        icon: 'copy',
        labelKey: 'blockMenuCopy',
        failureKey: 'blockMenuCopyFailed',
        settingKey: 'enableActionCopy',
    },
    cut: {
        icon: 'scissors',
        labelKey: 'blockMenuCut',
        failureKey: 'blockMenuCutFailed',
        settingKey: 'enableActionCut',
    },
    delete: {
        icon: 'trash-2',
        labelKey: 'blockMenuDelete',
        failureKey: 'blockMenuDeleteFailed',
        settingKey: 'enableActionDelete',
        warning: true,
    },
};

export const DEFAULT_BLOCK_MENU_ORDERS = {
    root: [
        'paragraph',
        'heading',
        'list',
        'quote',
        'callout',
        'code-block',
        'math-block',
        'mermaid',
        'comment',
        'custom',
    ],
    heading: BUILTIN_OPTIONS.heading.map((option) => option.id),
    list: BUILTIN_OPTIONS.list.map((option) => option.id),
    callout: BUILTIN_OPTIONS.callout.map((option) => option.id),
    custom: [],
    actions: ['copy-link', 'copy', 'cut', 'delete'],
} as const;

export type BlockMenuItemId = (typeof DEFAULT_BLOCK_MENU_ORDERS.root)[number];
export type BlockMenuListId = keyof typeof DEFAULT_BLOCK_MENU_ORDERS;
export type BlockMenuOrders = { root: BlockMenuItemId[] } & Record<Exclude<BlockMenuListId, 'root'>, string[]>;
export type BlockMenuSettings = Pick<
    DragNDropSettings,
    | 'blockMenuOrders'
    | 'customBlockStyles'
    | 'enableActionCopyLink'
    | 'enableActionCopy'
    | 'enableActionCut'
    | 'enableActionDelete'
>;
export type BlockTypeConversionOption = {
    id: string;
    target: ConvertTo;
    label: string;
    icon: string;
    style?: BlockStyleDefinition;
};
export type BlockMenuGroup = {
    id: Exclude<BlockMenuListId, 'root'>;
    label: string;
    icon: string;
    options: BlockTypeConversionOption[];
};
export type BlockMenuEntry = BlockTypeConversionOption | BlockMenuGroup;

/** Shared definitions and persisted order for settings, desktop and mobile menus. */
export function getBlockMenuEntries(settings: BlockMenuSettings): BlockMenuEntry[] {
    const i = t();
    const builtinOptions = (group: keyof typeof BUILTIN_OPTIONS): BlockTypeConversionOption[] =>
        BUILTIN_OPTIONS[group].map((option) => ({
            id: option.id,
            target: option.target,
            icon: option.icon,
            label: option.level === undefined ? i[option.labelKey] : `${i[option.labelKey]} ${option.level}`,
        }));
    const items: Record<BlockMenuItemId, BlockMenuEntry> = {
        paragraph: {
            id: 'paragraph',
            target: { type: BlockType.Paragraph },
            label: i.blockMenuParagraph,
            icon: BLOCK_TYPE_ICONS[BlockType.Paragraph],
        },
        heading: {
            id: 'heading',
            label: i.blockMenuHeading,
            icon: BLOCK_TYPE_ICONS[BlockType.Heading],
            options: builtinOptions('heading'),
        },
        list: {
            id: 'list',
            label: i.blockMenuList,
            icon: BLOCK_TYPE_ICONS[BlockType.ListItem],
            options: builtinOptions('list'),
        },
        quote: {
            id: 'quote',
            target: { type: BlockType.Blockquote },
            label: i.blockMenuQuote,
            icon: BLOCK_TYPE_ICONS[BlockType.Blockquote],
        },
        callout: {
            id: 'callout',
            label: i.blockMenuCallout,
            icon: BLOCK_TYPE_ICONS[BlockType.Callout],
            options: builtinOptions('callout'),
        },
        'code-block': {
            id: 'code-block',
            target: { type: BlockType.CodeBlock },
            label: i.blockMenuCodeBlock,
            icon: BLOCK_TYPE_ICONS[BlockType.CodeBlock],
        },
        'math-block': {
            id: 'math-block',
            target: { type: BlockType.MathBlock },
            label: i.blockMenuMathBlock,
            icon: BLOCK_TYPE_ICONS[BlockType.MathBlock],
        },
        mermaid: {
            id: 'mermaid',
            target: { template: '```mermaid\n${content}\n```' },
            label: i.blockMenuMermaid,
            icon: 'workflow',
        },
        comment: {
            id: 'comment',
            target: { type: BlockType.Comment },
            label: i.blockMenuComment,
            icon: BLOCK_TYPE_ICONS[BlockType.Comment],
        },
        custom: {
            id: 'custom',
            label: i.blockMenuCustom,
            icon: 'sparkles',
            options: settings.customBlockStyles.map((style) => ({
                id: style.id,
                target: style,
                label: style.label,
                icon: style.icon,
                style,
            })),
        },
    };
    for (const entry of Object.values(items)) {
        if ('options' in entry) {
            const options = new Map(entry.options.map((option) => [option.id, option]));
            entry.options = settings.blockMenuOrders[entry.id].map((id) => {
                const option = options.get(id);
                if (!option) throw new Error(`Dragger: unknown ${entry.id} menu item "${id}"`);
                return option;
            });
        }
    }
    return settings.blockMenuOrders.root.map((id) => items[id]);
}
