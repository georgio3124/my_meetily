import React from 'react';
import { afterAll, afterEach, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const originals = await Promise.all([
  '@tauri-apps/api/core',
  '@tauri-apps/api/event',
  '@tauri-apps/plugin-os',
  '../../src/components/onboarding/OnboardingContainer',
  '../../src/components/ui/tooltip',
  'sonner',
].map(async path => [path, { ...await import(path) }] as const));
afterAll(() => { for (const [path, exports] of originals) mock.module(path, () => exports); });

let platformName = 'windows';
let failCompletion = false;
let savedStatus: Record<string, unknown> | null = null;
const reload = mock(() => {});
const showError = mock(() => {});
const invoke = mock(async (command: string, args?: any): Promise<any> => {
  switch (command) {
    case 'get_onboarding_status': return savedStatus;
    case 'check_first_launch': return false;
    case 'builtin_ai_get_recommended_model': return 'test-summary-model';
    case 'builtin_ai_is_model_ready': return false;
    case 'parakeet_init': return;
    case 'parakeet_has_available_models': return false;
    case 'parakeet_get_available_models': return [];
    case 'save_onboarding_status_cmd': return;
    case 'complete_onboarding':
      if (failCompletion) throw new Error('Cannot save setup');
      savedStatus = {
        completed: true, current_step: 4,
        model_status: { parakeet: 'not_downloaded', summary: 'not_downloaded',
          selected_summary_model: args.model },
      };
      return;
    default: throw new Error(`Unexpected command: ${command}`);
  }
});
mock.module('@tauri-apps/api/core', () => ({ invoke }));
mock.module('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
mock.module('@tauri-apps/plugin-os', () => ({ platform: () => platformName }));
const Container = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
mock.module('../../src/components/onboarding/OnboardingContainer', () => ({ OnboardingContainer: Container }));
mock.module('../../src/components/ui/tooltip', () => ({
  Tooltip: Container, TooltipTrigger: Container, TooltipContent: Container, TooltipProvider: Container,
}));
mock.module('sonner', () => ({ toast: { error: showError } }));

const { OnboardingProvider, useOnboarding } = await import('../../src/contexts/OnboardingContext');
const { SetupOverviewStep } = await import('../../src/components/onboarding/steps/SetupOverviewStep');
let context: ReturnType<typeof useOnboarding>;
function Probe() {
  context = useOnboarding();
  return null;
}
let renderer: ReactTestRenderer | undefined;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
afterEach(async () => {
  if (renderer) await act(async () => renderer!.unmount());
  renderer = undefined;
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
  savedStatus = null;
  failCompletion = false;
  invoke.mockClear();
  reload.mockClear();
  showError.mockClear();
});

async function mount(platform: string) {
  platformName = platform;
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { location: { reload } },
  });
  await act(async () => {
    renderer = create(<OnboardingProvider><Probe /><SetupOverviewStep /></OnboardingProvider>);
  });
  if (!savedStatus) await act(async () => context.goToStep(2));
}
function button(text: string) {
  return renderer!.root.findAllByType('button').find(node => node.children.includes(text))!;
}
function expectNoDownloads() {
  expect(invoke.mock.calls.filter(([command]) =>
    command.includes('download_model') || command.includes('retry_download'))).toHaveLength(0);
}

for (const platform of ['windows', 'linux']) {
  test(`${platform}: finish setup without models or downloads, including after restart`, async () => {
    await mount(platform);
    await act(async () => button('Continue without downloading').props.onClick());
    expect(invoke).toHaveBeenCalledWith('complete_onboarding', { model: 'test-summary-model' });
    expect(reload).toHaveBeenCalledTimes(1);
    expectNoDownloads();
    await act(async () => renderer!.unmount());
    renderer = undefined;
    await mount(platform);
    expect(context.parakeetDownloaded).toBe(false);
    expect(context.summaryModelDownloaded).toBe(false);
    expectNoDownloads();
  });
}

test('macOS: skip downloads but retain the permissions step and finish without downloads', async () => {
  await mount('macos');
  await act(async () => button('Continue without downloading').props.onClick());
  expect(context.currentStep).toBe(4);
  expect(reload).not.toHaveBeenCalled();
  expect(invoke.mock.calls.filter(([command]) => command === 'complete_onboarding')).toHaveLength(0);
  await act(async () => context.completeOnboarding());
  expectNoDownloads();
});

test('failed offline completion shows an error and allows retry', async () => {
  await mount('windows');
  failCompletion = true;
  await act(async () => button('Continue without downloading').props.onClick());
  expect(showError).toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  expect(button('Continue without downloading').props.disabled).toBe(false);
  failCompletion = false;
  await act(async () => button('Continue without downloading').props.onClick());
  expect(reload).toHaveBeenCalledTimes(1);
  expectNoDownloads();
});

test('explicit download option still opens the existing download step', async () => {
  await mount('windows');
  await act(async () => button('Download models').props.onClick());
  expect(context.currentStep).toBe(3);
});
