import { Routes } from '@angular/router';

import { TableView } from './table-view';

export const routes: Routes = [
  // Home: i dati della tabella dbo.bots (modello Bot di Bot_web_api).
  { path: '', component: TableView, title: 'Bot – Dati', data: { schema: 'dbo', table: 'bots', heading: 'Home' } },
  { path: ':schema/:table', component: TableView },
  { path: '**', redirectTo: '' }
];
