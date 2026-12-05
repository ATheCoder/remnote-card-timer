import {
  AppEvents,
  QueueInteractionScore,
  type ReactRNPlugin,
  WidgetLocation,
  declareIndexPlugin,
} from '@remnote/plugin-sdk';
import { DEFAULTS, type Position, SETTINGS } from '../lib/constants';
import { Controller, type Host, type HostEvent } from '../lib/controller';

const EVENTS: Record<HostEvent, string> = {
  'queue-enter': AppEvents.QueueEnter,
  'queue-load-card': AppEvents.QueueLoadCard,
  'queue-complete-card': AppEvents.QueueCompleteCard,
  'queue-exit': AppEvents.QueueExit,
  'reveal-answer': AppEvents.RevealAnswer,
  'session-change': AppEvents.StorageSessionChange,
  'setting-change': AppEvents.SettingChanged,
};

/** The two places the timer can be shown. Only one is registered at a time. */
const WIDGETS = {
  bar: {
    file: 'timer_bar',
    location: WidgetLocation.QueueBelowTopBar,
    dimensions: { height: 28, width: '100%' },
  },
  toolbar: {
    file: 'timer_compact',
    location: WidgetLocation.QueueToolbar,
    dimensions: { height: 'auto', width: 'auto' },
  },
} as const;

let controller: Controller | undefined;
let placed: Position | undefined;
let stopWatchingPosition: (() => void) | undefined;

function hostFor(plugin: ReactRNPlugin): Host {
  return {
    getSetting: (id) => plugin.settings.getSetting(id),
    getLocal: (key) => plugin.storage.getLocal(key),
    setLocal: (key, value) => plugin.storage.setLocal(key, value),
    setSession: (key, value) => plugin.storage.setSession(key, value),
    currentCardId: async () => (await plugin.queue.getCurrentCard())?._id,
    hasRevealedAnswer: async () => (await plugin.queue.hasRevealedAnswer()) === true,
    inLookbackMode: async () => (await plugin.queue.inLookbackMode()) === true,
    showAnswer: () => plugin.queue.showAnswer(),
    rateForgot: () => plugin.queue.rateCurrentCard(QueueInteractionScore.AGAIN),
    toast: (message) => plugin.app.toast(message),
    on: (event, key, callback) => {
      plugin.event.addListener(EVENTS[event], key, callback);
      return () => plugin.event.removeListener(EVENTS[event], key, callback);
    },
  };
}

async function registerSettings(plugin: ReactRNPlugin) {
  await plugin.settings.registerNumberSetting({
    id: SETTINGS.seconds,
    title: 'Seconds per card',
    description: 'How long you get on the question side of each flashcard.',
    defaultValue: DEFAULTS.seconds,
  });

  await plugin.settings.registerDropdownSetting({
    id: SETTINGS.action,
    title: 'When time runs out',
    description:
      'Rating a card Forgot changes its schedule, exactly as if you had pressed Forgot yourself.',
    defaultValue: DEFAULTS.action,
    options: [
      { key: 'warn', value: 'warn', label: 'Only warn me' },
      { key: 'reveal', value: 'reveal', label: 'Reveal the answer' },
      {
        key: 'reveal-forgot',
        value: 'reveal-forgot',
        label: 'Reveal the answer, then rate it Forgot',
      },
    ],
  });

  await plugin.settings.registerNumberSetting({
    id: SETTINGS.answerSeconds,
    title: 'Seconds on the answer before rating Forgot',
    description:
      'Only used by "Reveal the answer, then rate it Forgot": how long the answer stays up before the card is rated.',
    defaultValue: DEFAULTS.answerSeconds,
  });

  await plugin.settings.registerDropdownSetting({
    id: SETTINGS.position,
    title: 'Where to show the timer',
    defaultValue: DEFAULTS.position,
    options: [
      { key: 'bar', value: 'bar', label: 'Bar below the queue header' },
      { key: 'toolbar', value: 'toolbar', label: 'Compact, in the queue toolbar' },
    ],
  });
}

async function placeWidget(plugin: ReactRNPlugin) {
  const setting = await plugin.settings.getSetting<string>(SETTINGS.position);
  const wanted: Position = setting === 'toolbar' ? 'toolbar' : 'bar';
  if (wanted === placed) return;
  if (placed) {
    await plugin.app.unregisterWidget(WIDGETS[placed].file, WIDGETS[placed].location);
  }
  const { file, location, dimensions } = WIDGETS[wanted];
  await plugin.app.registerWidget(file, location, { dimensions: { ...dimensions } });
  placed = wanted;
}

async function onActivate(plugin: ReactRNPlugin) {
  await registerSettings(plugin);

  const timer = new Controller(hostFor(plugin));
  controller = timer;
  await timer.start();

  await plugin.app.registerCommand({
    id: 'card-timer-toggle',
    name: 'Card Timer: Turn On or Off',
    description: 'Switch the flashcard countdown on or off for every card.',
    action: async () => {
      const enabled = await timer.toggleEnabled();
      await plugin.app.toast(enabled ? 'Card Timer is on.' : 'Card Timer is off.');
    },
  });

  await plugin.app.registerCommand({
    id: 'card-timer-pause',
    name: 'Card Timer: Pause or Resume This Card',
    description: 'Pause the countdown on the current flashcard, or start it again.',
    action: () => timer.togglePause(),
  });

  placed = undefined;
  await placeWidget(plugin);
  const onPositionChange = () => void placeWidget(plugin);
  plugin.event.addListener(AppEvents.SettingChanged, SETTINGS.position, onPositionChange);
  stopWatchingPosition = () =>
    plugin.event.removeListener(AppEvents.SettingChanged, SETTINGS.position, onPositionChange);
}

async function onDeactivate(_: ReactRNPlugin) {
  stopWatchingPosition?.();
  stopWatchingPosition = undefined;
  await controller?.stop();
  controller = undefined;
}

declareIndexPlugin(onActivate, onDeactivate);
