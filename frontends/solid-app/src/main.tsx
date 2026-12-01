import { render } from '@solidjs/web';
import '@job-workbench/ui-tokens/tokens.css';
import '@job-workbench/ui-tokens/workbench.css';
import { App } from './App.tsx';

render(() => <App />, document.getElementById('root')!);
