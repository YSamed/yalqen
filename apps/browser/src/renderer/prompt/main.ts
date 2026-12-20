import '../locale';
import { mount } from 'svelte';
import CardMenu from './CardMenu.svelte';
import SitePrompt from './SitePrompt.svelte';
import '../app.css';
import './card.css';

mount(SitePrompt, { target: document.getElementById('app')! });
mount(CardMenu, { target: document.body });
