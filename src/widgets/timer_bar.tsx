import { renderWidget } from '@remnote/plugin-sdk';
import { TimerView } from '../lib/TimerView';

const TimerBar = () => <TimerView variant="bar" />;

renderWidget(TimerBar);
