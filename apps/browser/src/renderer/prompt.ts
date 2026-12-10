import './locale';
import { mount } from 'svelte';
import CardMenu from './prompt/CardMenu.svelte';
import SitePrompt from './prompt/SitePrompt.svelte';
import './app.css';
import './prompt/card.css';

mount(SitePrompt, { target: document.getElementById('app')! });
mount(CardMenu, { target: document.body });
