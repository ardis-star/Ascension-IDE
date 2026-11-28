/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { refineServiceDecorator } from '../../../../platform/instantiation/common/instantiation.js';
import { Event } from '../../../../base/common/event.js';
import { Color } from '../../../../base/common/color.js';
import { IColorTheme, IThemeService, IFileIconTheme, IProductIconTheme } from '../../../../platform/theme/common/themeService.js';
import { ConfigurationTarget } from '../../../../platform/configuration/common/configuration.js';
import { isBoolean, isString } from '../../../../base/common/types.js';
import { IconContribution, IconDefinition } from '../../../../platform/theme/common/iconRegistry.js';
import { ColorScheme, ThemeTypeSelector } from '../../../../platform/theme/common/theme.js';

export const IWorkbenchThemeService = refineServiceDecorator<IThemeService, IWorkbenchThemeService>(IThemeService);

export const THEME_SCOPE_OPEN_PAREN = '[';
export const THEME_SCOPE_CLOSE_PAREN = ']';
export const THEME_SCOPE_WILDCARD = '*';

export const themeScopeRegex = /\[(.+?)\]/g;

export enum ThemeSettings {
	COLOR_THEME = 'workbench.colorTheme',
	FILE_ICON_THEME = 'workbench.iconTheme',
	PRODUCT_ICON_THEME = 'workbench.productIconTheme',
	COLOR_CUSTOMIZATIONS = 'workbench.colorCustomizations',
	TOKEN_COLOR_CUSTOMIZATIONS = 'editor.tokenColorCustomizations',
	SEMANTIC_TOKEN_COLOR_CUSTOMIZATIONS = 'editor.semanticTokenColorCustomizations',

	PREFERRED_DARK_THEME = 'workbench.preferredDarkColorTheme',
	PREFERRED_LIGHT_THEME = 'workbench.preferredLightColorTheme',
	PREFERRED_HC_DARK_THEME = 'workbench.preferredHighContrastColorTheme', /* id kept for compatibility reasons */
	PREFERRED_HC_LIGHT_THEME = 'workbench.preferredHighContrastLightColorTheme',
	DETECT_COLOR_SCHEME = 'window.autoDetectColorScheme',
	DETECT_HC = 'window.autoDetectHighContrast',

	SYSTEM_COLOR_THEME = 'window.systemColorTheme'
}

export enum ThemeSettingDefaults {
	// ASCENSION IDE ships a single color theme: every scheme resolves to it.
	COLOR_THEME_DARK = 'ASCENSION Midnight',
	COLOR_THEME_LIGHT = 'ASCENSION Midnight',
	COLOR_THEME_HC_DARK = 'ASCENSION Midnight',
	COLOR_THEME_HC_LIGHT = 'ASCENSION Midnight',

	COLOR_THEME_DARK_OLD = 'ASCENSION Midnight',
	COLOR_THEME_LIGHT_OLD = 'ASCENSION Midnight',

	FILE_ICON_THEME = 'vs-seti',
	PRODUCT_ICON_THEME = 'Default',
}

export const COLOR_THEME_DARK_INITIAL_COLORS = {
	'actionBar.toggledBackground': '#2f4a63',
	'activityBar.activeBorder': '#8fabd4',
	'activityBar.background': '#2f4a63',
	'activityBar.border': '#2f4a63',
	'activityBar.foreground': '#8fabd4',
	'activityBar.inactiveForeground': '#5b91a380',
	'activityBarBadge.background': '#8fabd4',
	'activityBarBadge.foreground': '#131b2b',
	'badge.background': '#8fabd4',
	'badge.foreground': '#131b2b',
	'button.background': '#8fabd4',
	'button.border': '#00000000',
	'button.foreground': '#131b2b',
	'button.hoverBackground': '#2f4a63',
	'button.secondaryBackground': '#2f4a63',
	'button.secondaryForeground': '#8fabd4',
	'button.secondaryHoverBackground': '#8fabd4',
	'chat.slashCommandBackground': '#2f4a6366',
	'chat.slashCommandForeground': '#5b91a3',
	'chat.editedFileForeground': '#5b91a3',
	'checkbox.background': '#131b2b',
	'checkbox.border': '#2f4a63',
	'debugToolBar.background': '#131b2b',
	'descriptionForeground': '#5b91a3B3',
	'dropdown.background': '#131b2b',
	'dropdown.border': '#2f4a63',
	'dropdown.foreground': '#8fabd4',
	'dropdown.listBackground': '#131b2b',
	'editor.background': '#131b2b',
	'editor.findMatchBackground': '#8fabd459',
	'editor.foreground': '#8fabd4',
	'editor.inactiveSelectionBackground': '#5b91a31F',
	'editor.selectionHighlightBackground': '#5b91a326',
	'editorGroup.border': '#2f4a63',
	'editorGroupHeader.tabsBackground': '#131b2b',
	'editorGroupHeader.tabsBorder': '#2f4a63',
	'editorGutter.addedBackground': '#5b91a3',
	'editorGutter.deletedBackground': '#e06c75',
	'editorGutter.modifiedBackground': '#8fabd4',
	'editorIndentGuide.activeBackground1': '#8fabd4',
	'editorIndentGuide.background1': '#2f4a6366',
	'editorLineNumber.activeForeground': '#5b91a3',
	'editorLineNumber.foreground': '#5b91a359',
	'editorOverviewRuler.border': '#2f4a63',
	'editorWidget.background': '#131b2b',
	'errorForeground': '#e06c75',
	'focusBorder': '#8fabd4',
	'foreground': '#8fabd4',
	'icon.foreground': '#5b91a3',
	'input.background': '#131b2b',
	'input.border': '#2f4a63',
	'input.foreground': '#8fabd4',
	'input.placeholderForeground': '#5b91a380',
	'inputOption.activeBackground': '#2f4a63',
	'inputOption.activeBorder': '#8fabd4',
	'keybindingLabel.foreground': '#8fabd4',
	'list.activeSelectionIconForeground': '#8fabd4',
	'list.dropBackground': '#2f4a63',
	'menu.background': '#131b2b',
	'menu.border': '#2f4a63',
	'menu.foreground': '#8fabd4',
	'menu.selectionBackground': '#2f4a63',
	'menu.separatorBackground': '#2f4a63',
	'notificationCenterHeader.background': '#2f4a63',
	'notificationCenterHeader.foreground': '#8fabd4',
	'notifications.background': '#131b2b',
	'notifications.border': '#2f4a63',
	'notifications.foreground': '#8fabd4',
	'panel.background': '#131b2b',
	'panel.border': '#2f4a63',
	'panelInput.border': '#2f4a63',
	'panelTitle.activeBorder': '#8fabd4',
	'panelTitle.activeForeground': '#8fabd4',
	'panelTitle.inactiveForeground': '#5b91a380',
	'peekViewEditor.background': '#131b2b',
	'peekViewEditor.matchHighlightBackground': '#2f4a63A6',
	'peekViewResult.background': '#131b2b',
	'peekViewResult.matchHighlightBackground': '#2f4a63A6',
	'pickerGroup.border': '#2f4a63',
	'ports.iconRunningProcessForeground': '#8fabd4',
	'progressBar.background': '#8fabd4',
	'quickInput.background': '#131b2b',
	'quickInput.foreground': '#8fabd4',
	'settings.dropdownBackground': '#131b2b',
	'settings.dropdownBorder': '#2f4a63',
	'settings.headerForeground': '#8fabd4',
	'settings.modifiedItemIndicator': '#8fabd4',
	'sideBar.background': '#131b2b',
	'sideBar.border': '#2f4a63',
	'sideBar.foreground': '#8fabd4',
	'sideBarSectionHeader.background': '#131b2b',
	'sideBarSectionHeader.border': '#2f4a63',
	'sideBarSectionHeader.foreground': '#5b91a3',
	'sideBarTitle.foreground': '#8fabd4',
	'statusBar.background': '#2f4a63',
	'statusBar.border': '#2f4a63',
	'statusBar.debuggingBackground': '#8fabd4',
	'statusBar.debuggingForeground': '#131b2b',
	'statusBar.focusBorder': '#8fabd4',
	'statusBar.foreground': '#5b91a3',
	'statusBar.noFolderBackground': '#131b2b',
	'statusBarItem.focusBorder': '#8fabd4',
	'statusBarItem.prominentBackground': '#2f4a63',
	'statusBarItem.remoteBackground': '#8fabd4',
	'statusBarItem.remoteForeground': '#131b2b',
	'tab.activeBackground': '#131b2b',
	'tab.activeBorder': '#00000000',
	'tab.activeBorderTop': '#8fabd4',
	'tab.activeForeground': '#8fabd4',
	'tab.border': '#2f4a63',
	'tab.hoverBackground': '#2f4a63',
	'tab.inactiveBackground': '#131b2b',
	'tab.inactiveForeground': '#5b91a3A6',
	'tab.lastPinnedBorder': '#2f4a63',
	'tab.selectedBackground': '#131b2b',
	'tab.selectedBorderTop': '#8fabd4',
	'tab.selectedForeground': '#8fabd4',
	'tab.unfocusedActiveBorder': '#00000000',
	'tab.unfocusedActiveBorderTop': '#2f4a63',
	'tab.unfocusedHoverBackground': '#2f4a63',
	'terminal.foreground': '#8fabd4',
	'terminal.inactiveSelectionBackground': '#2f4a6380',
	'terminal.tab.activeBorder': '#8fabd4',
	'textBlockQuote.background': '#131b2b',
	'textBlockQuote.border': '#2f4a63',
	'textCodeBlock.background': '#131b2b',
	'textLink.activeForeground': '#8fabd4',
	'textLink.foreground': '#8fabd4',
	'textPreformat.background': '#2f4a63',
	'textPreformat.foreground': '#8fabd4',
	'textSeparator.foreground': '#2f4a63',
	'titleBar.activeBackground': '#131b2b',
	'titleBar.activeForeground': '#8fabd4',
	'titleBar.border': '#2f4a63',
	'titleBar.inactiveBackground': '#131b2b',
	'titleBar.inactiveForeground': '#5b91a380',
	'welcomePage.progress.foreground': '#8fabd4',
	'welcomePage.tileBackground': '#131b2b',
	'widget.border': '#2f4a63'
};

// ASCENSION IDE is dark only: every scheme starts from the same palette.
export const COLOR_THEME_LIGHT_INITIAL_COLORS = COLOR_THEME_DARK_INITIAL_COLORS;




export interface IWorkbenchTheme {
	readonly id: string;
	readonly label: string;
	readonly extensionData?: ExtensionData;
	readonly description?: string;
	readonly settingsId: string | null;
}

export interface IWorkbenchColorTheme extends IWorkbenchTheme, IColorTheme {
	readonly settingsId: string;
	readonly tokenColors: ITextMateThemingRule[];
}

export interface IColorMap {
	[id: string]: Color;
}

export interface IWorkbenchFileIconTheme extends IWorkbenchTheme, IFileIconTheme {
}

export interface IWorkbenchProductIconTheme extends IWorkbenchTheme, IProductIconTheme {
	readonly settingsId: string;

	getIcon(icon: IconContribution): IconDefinition | undefined;
}

export type ThemeSettingTarget = ConfigurationTarget | undefined | 'auto' | 'preview';


export interface IWorkbenchThemeService extends IThemeService {
	readonly _serviceBrand: undefined;
	setColorTheme(themeId: string | undefined | IWorkbenchColorTheme, settingsTarget: ThemeSettingTarget): Promise<IWorkbenchColorTheme | null>;
	getColorTheme(): IWorkbenchColorTheme;
	getColorThemes(): Promise<IWorkbenchColorTheme[]>;
	getMarketplaceColorThemes(publisher: string, name: string, version: string): Promise<IWorkbenchColorTheme[]>;
	readonly onDidColorThemeChange: Event<IWorkbenchColorTheme>;

	getPreferredColorScheme(): ColorScheme | undefined;

	setFileIconTheme(iconThemeId: string | undefined | IWorkbenchFileIconTheme, settingsTarget: ThemeSettingTarget): Promise<IWorkbenchFileIconTheme>;
	getFileIconTheme(): IWorkbenchFileIconTheme;
	getFileIconThemes(): Promise<IWorkbenchFileIconTheme[]>;
	getMarketplaceFileIconThemes(publisher: string, name: string, version: string): Promise<IWorkbenchFileIconTheme[]>;
	readonly onDidFileIconThemeChange: Event<IWorkbenchFileIconTheme>;

	setProductIconTheme(iconThemeId: string | undefined | IWorkbenchProductIconTheme, settingsTarget: ThemeSettingTarget): Promise<IWorkbenchProductIconTheme>;
	getProductIconTheme(): IWorkbenchProductIconTheme;
	getProductIconThemes(): Promise<IWorkbenchProductIconTheme[]>;
	getMarketplaceProductIconThemes(publisher: string, name: string, version: string): Promise<IWorkbenchProductIconTheme[]>;
	readonly onDidProductIconThemeChange: Event<IWorkbenchProductIconTheme>;
}

export interface IThemeScopedColorCustomizations {
	[colorId: string]: string;
}

export interface IColorCustomizations {
	[colorIdOrThemeScope: string]: IThemeScopedColorCustomizations | string;
}

export interface IThemeScopedTokenColorCustomizations {
	[groupId: string]: ITextMateThemingRule[] | ITokenColorizationSetting | boolean | string | undefined;
	comments?: string | ITokenColorizationSetting;
	strings?: string | ITokenColorizationSetting;
	numbers?: string | ITokenColorizationSetting;
	keywords?: string | ITokenColorizationSetting;
	types?: string | ITokenColorizationSetting;
	functions?: string | ITokenColorizationSetting;
	variables?: string | ITokenColorizationSetting;
	textMateRules?: ITextMateThemingRule[];
	semanticHighlighting?: boolean; // deprecated, use ISemanticTokenColorCustomizations.enabled instead
}

export interface ITokenColorCustomizations {
	[groupIdOrThemeScope: string]: IThemeScopedTokenColorCustomizations | ITextMateThemingRule[] | ITokenColorizationSetting | boolean | string | undefined;
	comments?: string | ITokenColorizationSetting;
	strings?: string | ITokenColorizationSetting;
	numbers?: string | ITokenColorizationSetting;
	keywords?: string | ITokenColorizationSetting;
	types?: string | ITokenColorizationSetting;
	functions?: string | ITokenColorizationSetting;
	variables?: string | ITokenColorizationSetting;
	textMateRules?: ITextMateThemingRule[];
	semanticHighlighting?: boolean; // deprecated, use ISemanticTokenColorCustomizations.enabled instead
}

export interface IThemeScopedSemanticTokenColorCustomizations {
	[styleRule: string]: ISemanticTokenRules | boolean | undefined;
	enabled?: boolean;
	rules?: ISemanticTokenRules;
}

export interface ISemanticTokenColorCustomizations {
	[styleRuleOrThemeScope: string]: IThemeScopedSemanticTokenColorCustomizations | ISemanticTokenRules | boolean | undefined;
	enabled?: boolean;
	rules?: ISemanticTokenRules;
}

export interface IThemeScopedExperimentalSemanticTokenColorCustomizations {
	[themeScope: string]: ISemanticTokenRules | undefined;
}

export interface IExperimentalSemanticTokenColorCustomizations {
	[styleRuleOrThemeScope: string]: IThemeScopedExperimentalSemanticTokenColorCustomizations | ISemanticTokenRules | undefined;
}

export type IThemeScopedCustomizations =
	IThemeScopedColorCustomizations
	| IThemeScopedTokenColorCustomizations
	| IThemeScopedExperimentalSemanticTokenColorCustomizations
	| IThemeScopedSemanticTokenColorCustomizations;

export type IThemeScopableCustomizations =
	IColorCustomizations
	| ITokenColorCustomizations
	| IExperimentalSemanticTokenColorCustomizations
	| ISemanticTokenColorCustomizations;

export interface ISemanticTokenRules {
	[selector: string]: string | ISemanticTokenColorizationSetting | undefined;
}

export interface ITextMateThemingRule {
	name?: string;
	scope?: string | string[];
	settings: ITokenColorizationSetting;
}

export interface ITokenColorizationSetting {
	foreground?: string;
	background?: string;
	fontStyle?: string; /* [italic|bold|underline|strikethrough] */
}

export interface ISemanticTokenColorizationSetting {
	foreground?: string;
	fontStyle?: string; /* [italic|bold|underline|strikethrough] */
	bold?: boolean;
	underline?: boolean;
	strikethrough?: boolean;
	italic?: boolean;
}

export interface ExtensionData {
	extensionId: string;
	extensionPublisher: string;
	extensionName: string;
	extensionIsBuiltin: boolean;
}

export namespace ExtensionData {
	export function toJSONObject(d: ExtensionData | undefined): any {
		return d && { _extensionId: d.extensionId, _extensionIsBuiltin: d.extensionIsBuiltin, _extensionName: d.extensionName, _extensionPublisher: d.extensionPublisher };
	}
	export function fromJSONObject(o: any): ExtensionData | undefined {
		if (o && isString(o._extensionId) && isBoolean(o._extensionIsBuiltin) && isString(o._extensionName) && isString(o._extensionPublisher)) {
			return { extensionId: o._extensionId, extensionIsBuiltin: o._extensionIsBuiltin, extensionName: o._extensionName, extensionPublisher: o._extensionPublisher };
		}
		return undefined;
	}
	export function fromName(publisher: string, name: string, isBuiltin = false): ExtensionData {
		return { extensionPublisher: publisher, extensionId: `${publisher}.${name}`, extensionName: name, extensionIsBuiltin: isBuiltin };
	}
}

export interface IThemeExtensionPoint {
	id: string;
	label?: string;
	description?: string;
	path: string;
	uiTheme?: ThemeTypeSelector;
	_watch: boolean; // unsupported options to watch location
}
