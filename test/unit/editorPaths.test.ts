import { shallowMount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';

import SelectableVisualization from '~/components/SelectableVisualization.vue';
import { getTitleAttr } from '~/util/color';
import { buildTooltip } from '~/util/tooltip';
import { pathBasename } from '~/util/paths';

beforeEach(() => setActivePinia(createPinia()));

test.each([
  ['/home/me/project/', 'project'],
  ['C:\\Users\\me\\project\\', 'project'],
  ['', ''],
  ['/', ''],
  ['\\', ''],
  ['main.py', 'main.py'],
])('basename of %s is %s', (path, expected) => {
  expect(pathBasename(path)).toBe(expected);
});

const paths = [
  '/home/me/project/main.py',
  'C:\\Users\\me\\project\\main.py',
  '\\\\server\\share\\project\\main.py',
  'C:\\Users/me\\project/main.py',
];

test.each(paths)('editor labels, tooltip and color seed use the basename of %s', file => {
  const event = {
    timestamp: '2026-12-20T00:00:00Z',
    duration: 60,
    data: { file, project: file.replace(/[/\\]main\.py$/, ''), language: 'python' },
  };
  const wrapper = shallowMount(SelectableVisualization, {
    props: { type: 'top_editor_files', editable: false },
    global: { stubs: { 'aw-summary': true, 'b-alert': true, icon: true } },
  });
  const vm = wrapper.vm as any;
  expect(vm.top_editor_files_namefunc(event)).toBe('main.py');
  expect(vm.top_editor_projects_namefunc(event)).toBe('project');
  expect(getTitleAttr({ type: 'app.editor.activity' }, event)).toBe('main.py');
  const tooltip = document.createElement('div');
  tooltip.innerHTML = buildTooltip({ type: 'app.editor.activity' }, event);
  const filenameRow = Array.from(tooltip.querySelectorAll('tr')).find(
    row => row.querySelector('th')?.textContent === 'Filename'
  );
  expect(filenameRow?.querySelector('td')?.textContent).toBe('main.py');
  const pathRow = Array.from(tooltip.querySelectorAll('tr')).find(
    row => row.querySelector('th')?.textContent === 'Path'
  );
  expect(pathRow?.querySelector('td')?.textContent).toBe(file);
  expect(vm.top_editor_files_hoverfunc(event)).toContain(file);
  wrapper.unmount();
});

test('missing editor fields remain empty', () => {
  const wrapper = shallowMount(SelectableVisualization, {
    props: { type: 'top_editor_files', editable: false },
    global: { stubs: { 'aw-summary': true, 'b-alert': true, icon: true } },
  });
  const vm = wrapper.vm as any;
  const event = { timestamp: '2026-12-20T00:00:00Z', duration: 60, data: {} };
  expect(vm.top_editor_files_namefunc(event)).toBe('');
  expect(vm.top_editor_projects_namefunc(event)).toBe('');
  expect(getTitleAttr({ type: 'app.editor.activity' }, event)).toBe('');
  expect(buildTooltip({ type: 'app.editor.activity' }, event)).not.toContain('undefined');
  wrapper.unmount();
});
