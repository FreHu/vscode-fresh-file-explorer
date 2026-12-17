import { mount } from 'svelte'
import DiffView from './DiffView.svelte'
import '../protocol'

mount(DiffView, { target: document.getElementById('app')! })
