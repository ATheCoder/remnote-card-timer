import { renderWidget } from '@remnote/plugin-sdk';
import { TimerView } from '../lib/TimerView';

const TimerCompact = () => <TimerView variant="compact" />;

renderWidget(TimerCompact);
