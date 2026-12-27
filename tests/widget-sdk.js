// Browser-only SDK stand-in. Both widgets render their real React components.
import { createElement } from 'react';
import { render, unmountComponentAtNode } from 'react-dom';

export const BuiltInPowerupCodes = { DailyDocument: 'd' };
export const WidgetLocation = {};
export const host = {
  kb: { getCurrentKnowledgeBaseData: async () => ({ _id: 'test' }) },
  storage: {},
  rem: {},
  widget: {
    getWidgetContext: async () => ({ documentId: 'test', contextData: { date: '2024-02-29' } })
  }
};
export const usePlugin = () => host;
const root = document.getElementById('fixture');
export const unmount = () => unmountComponentAtNode(root);
export const widgets = [];
export function renderWidget(Component) {
  widgets.push(() => render(createElement(Component), root));
}
