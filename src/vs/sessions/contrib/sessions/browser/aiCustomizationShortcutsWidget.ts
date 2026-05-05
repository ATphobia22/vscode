/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import '../../../browser/media/sidebarActionButton.css';
import './media/customizationsToolbar.css';
import * as DOM from '../../../../base/browser/dom.js';
import { Gesture, EventType as TouchEventType } from '../../../../base/browser/touch.js';
import { Codicon } from '../../../../base/common/codicons.js';
import { Disposable, MutableDisposable } from '../../../../base/common/lifecycle.js';
import { autorun, derived } from '../../../../base/common/observable.js';
import { ThemeIcon } from '../../../../base/common/themables.js';
import { localize } from '../../../../nls.js';
import { HiddenItemStrategy, MenuWorkbenchToolBar } from '../../../../platform/actions/browser/toolbar.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { Button } from '../../../../base/browser/ui/button/button.js';
import { CountBadge } from '../../../../base/browser/ui/countBadge/countBadge.js';
import { defaultButtonStyles, defaultCountBadgeStyles } from '../../../../platform/theme/browser/defaultStyles.js';
import { KeyCode } from '../../../../base/common/keyCodes.js';
import { StandardKeyboardEvent } from '../../../../base/browser/keyboardEvent.js';
import { IMcpService } from '../../../../workbench/contrib/mcp/common/mcpTypes.js';
import { IAICustomizationItemsModel } from '../../../../workbench/contrib/chat/browser/aiCustomization/aiCustomizationItemsModel.js';
import { ICustomizationHarnessService } from '../../../../workbench/contrib/chat/common/customizationHarnessService.js';
import { CUSTOMIZATION_ITEMS } from './customizationsToolbar.contribution.js';
import { Menus } from '../../../browser/menus.js';
import { IEditorService } from '../../../../workbench/services/editor/common/editorService.js';
import { AICustomizationManagementEditor } from '../../../../workbench/contrib/chat/browser/aiCustomization/aiCustomizationManagementEditor.js';
import { AICustomizationManagementEditorInput } from '../../../../workbench/contrib/chat/browser/aiCustomization/aiCustomizationManagementEditorInput.js';

const $ = DOM.$;

const CUSTOMIZATIONS_COLLAPSED_KEY = 'agentSessions.customizationsCollapsed';

export interface IAICustomizationShortcutsWidgetOptions {
	readonly onDidChangeLayout?: () => void;
}

export class AICustomizationShortcutsWidget extends Disposable {

	private _header: HTMLElement | undefined;

	constructor(
		container: HTMLElement,
		options: IAICustomizationShortcutsWidgetOptions | undefined,
		@IInstantiationService private readonly instantiationService: IInstantiationService,
		@IStorageService private readonly storageService: IStorageService,
		@IMcpService private readonly mcpService: IMcpService,
		@IAICustomizationItemsModel private readonly itemsModel: IAICustomizationItemsModel,
		@ICustomizationHarnessService private readonly harnessService: ICustomizationHarnessService,
		@IEditorService private readonly editorService: IEditorService,
	) {
		super();

		this._render(container, options);
	}

	private _render(parent: HTMLElement, options: IAICustomizationShortcutsWidgetOptions | undefined): void {
		// Get initial collapsed state
		const isCollapsed = this.storageService.getBoolean(CUSTOMIZATIONS_COLLAPSED_KEY, StorageScope.PROFILE, false);

		const container = DOM.append(parent, $('.ai-customization-toolbar'));
		if (isCollapsed) {
			container.classList.add('collapsed');
		}

		// Header — entire row is clickable to toggle expansion (mirrors the
		// standard VS Code view header behaviour). Layout is:
		//   [chevron] [title]  [actions: home] [count badge]
		const toggleCollapseLabel = localize('toggleCustomizationsCollapse', "Toggle Customizations Section");
		const header = DOM.append(container, $('.ai-customization-header'));
		header.classList.toggle('collapsed', isCollapsed);
		header.tabIndex = 0;
		header.setAttribute('role', 'button');
		header.setAttribute('aria-label', toggleCollapseLabel);
		header.setAttribute('aria-expanded', String(!isCollapsed));
		header.title = toggleCollapseLabel;
		this._header = header;

		// Chevron (left)
		const chevron = DOM.append(header, $('.ai-customization-chevron'));
		chevron.classList.add(...ThemeIcon.asClassNameArray(isCollapsed ? Codicon.chevronRight : Codicon.chevronDown));

		// Title
		const title = DOM.append(header, $('.ai-customization-title'));
		title.textContent = localize('customizations', "Customizations");

		// Actions container — clicks/taps here are explicitly prevented
		// from toggling the section, so the home action behaves like a
		// standard view title action.
		const headerActions = DOM.append(header, $('.ai-customization-header-actions'));
		this._register(Gesture.addTarget(headerActions));
		for (const eventType of [DOM.EventType.CLICK, TouchEventType.Tap]) {
			this._register(DOM.addDisposableListener(headerActions, eventType, e => e.preventDefault()));
		}

		const openOverviewLabel = localize('openCustomizationsOverview', "Open Customizations Overview");
		const openOverviewButton = this._register(new Button(headerActions, {
			...defaultButtonStyles,
			secondary: true,
			title: openOverviewLabel,
			ariaLabel: openOverviewLabel,
			supportIcons: true,
			buttonSecondaryBackground: 'transparent',
			buttonSecondaryHoverBackground: undefined,
			buttonSecondaryForeground: undefined,
			buttonSecondaryBorder: undefined,
		}));
		openOverviewButton.element.classList.add('ai-customization-overview-button');
		openOverviewButton.label = `$(${Codicon.home.id})`;
		this._register(openOverviewButton.onDidClick(e => {
			e?.preventDefault();
			this._openWelcomePage();
		}));

		// Count badge (after the title actions)
		const headerCountContainer = DOM.append(header, $('.ai-customization-header-count.hidden'));
		const headerCountBadge = this._register(new CountBadge(headerCountContainer, { count: 0 }, defaultCountBadgeStyles));

		// Toolbar container — ARIA-controlled by the header for collapse state
		const toolbarContentId = 'ai-customization-toolbar-content';
		const toolbarContainer = DOM.append(container, $('.ai-customization-toolbar-content.sidebar-action-list'));
		toolbarContainer.id = toolbarContentId;
		header.setAttribute('aria-controls', toolbarContentId);

		const toolbar = this._register(this.instantiationService.createInstance(MenuWorkbenchToolBar, toolbarContainer, Menus.SidebarCustomizations, {
			hiddenItemStrategy: HiddenItemStrategy.NoHide,
			toolbarOptions: { primaryGroup: () => true },
			telemetrySource: 'sidebarCustomizations',
		}));

		// Re-layout when toolbar items change (e.g., Plugins item appearing after extension activation)
		this._register(toolbar.onDidChangeMenuItems(() => {
			options?.onDidChangeLayout?.();
		}));

		// Header total = sum of the same counts shown by each visible sidebar
		// link (CUSTOMIZATION_ITEMS). This guarantees the header value equals
		// the sum of the per-link badges by construction — and excludes
		// sections like Prompts that the editor exposes but the sidebar does
		// not surface, plus any sections the active harness hides via
		// `hiddenSections` (e.g. Claude doesn't show Prompts; AHP doesn't
		// show MCP Servers).
		const totalCount = derived(reader => {
			this.harnessService.activeHarness.read(reader);
			this.harnessService.availableHarnesses.read(reader);
			const hidden = new Set(this.harnessService.getActiveDescriptor().hiddenSections ?? []);
			let total = 0;
			for (const config of CUSTOMIZATION_ITEMS) {
				if (hidden.has(config.section)) {
					continue;
				}
				if (config.modelSection) {
					total += this.itemsModel.getCount(config.modelSection).read(reader);
				} else if (config.isMcp) {
					total += this.mcpService.servers.read(reader).length;
				} else if (config.isPlugins) {
					total += this.itemsModel.getPluginCount().read(reader);
				}
			}
			return total;
		});
		this._register(autorun(reader => {
			const value = totalCount.read(reader);
			headerCountContainer.classList.toggle('hidden', value === 0);
			headerCountBadge.setCount(value);
		}));

		// Toggle collapse on header interactions
		const transitionListener = this._register(new MutableDisposable());
		const toggleCollapse = () => {
			const collapsed = container.classList.toggle('collapsed');
			header.classList.toggle('collapsed', collapsed);
			this.storageService.store(CUSTOMIZATIONS_COLLAPSED_KEY, collapsed, StorageScope.PROFILE, StorageTarget.USER);
			header.setAttribute('aria-expanded', String(!collapsed));
			chevron.classList.remove(...ThemeIcon.asClassNameArray(Codicon.chevronRight), ...ThemeIcon.asClassNameArray(Codicon.chevronDown));
			chevron.classList.add(...ThemeIcon.asClassNameArray(collapsed ? Codicon.chevronRight : Codicon.chevronDown));

			// Re-layout after the transition
			transitionListener.value = DOM.addDisposableListener(toolbarContainer, 'transitionend', () => {
				transitionListener.clear();
				options?.onDidChangeLayout?.();
			});
		};

		// Whole header is clickable for toggle. Skip when the click was
		// preventDefault'd by something inside the actions container so the
		// home action doesn't double as a collapse toggle.
		this._register(Gesture.addTarget(header));
		for (const eventType of [DOM.EventType.CLICK, TouchEventType.Tap]) {
			this._register(DOM.addDisposableListener(header, eventType, e => {
				if (!e.defaultPrevented) {
					toggleCollapse();
				}
			}));
		}

		// Keyboard support — Enter/Space toggles when focus is on the header.
		this._register(DOM.addDisposableListener(header, DOM.EventType.KEY_DOWN, e => {
			const event = new StandardKeyboardEvent(e);
			if (event.target !== header) {
				return;
			}
			if (event.keyCode === KeyCode.Enter || event.keyCode === KeyCode.Space) {
				event.preventDefault();
				event.stopPropagation();
				toggleCollapse();
			}
		}));
	}

	private async _openWelcomePage(): Promise<void> {
		const input = AICustomizationManagementEditorInput.getOrCreate();
		const editor = await this.editorService.openEditor(input, { pinned: true });
		if (editor instanceof AICustomizationManagementEditor) {
			editor.showWelcomePage();
		}
	}

	focus(): void {
		this._header?.focus();
	}
}
