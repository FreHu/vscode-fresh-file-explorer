import { mount } from 'svelte'
import App from './App.svelte'
import '../protocol'

mount(App, { target: document.getElementById('app')! })
