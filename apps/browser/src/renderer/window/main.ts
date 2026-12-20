import '../locale';
import { mount } from 'svelte';
import App from './App.svelte';
import { installTooltips } from './tooltips';
import '../app.css';

mount(App, { target: document.getElementById('app')! });
installTooltips(window.yalqen.send);
