import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { catchError, map, of, scan, startWith, switchMap } from 'rxjs';

import { BotApi, SortColumn, TablePage, isSortable, schemaLabel, tableLabel } from './bot-api';

interface ViewState {
  loading: boolean;
  error: string | null;
  data: TablePage | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const dateFormat = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'medium' });
const numberFormat = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 8 });

/**
 * Mette la colonna isin subito dopo symbol (anche se nel database è in fondo alla tabella)
 * e la colonna nomeTitolo, se presente, per prima a sinistra, seguita da signalCandleTime.
 */
function orderColumns(columns: string[]): string[] {
  const ordered = [...columns];
  if (ordered.includes('symbol') && ordered.includes('isin')) {
    ordered.splice(ordered.indexOf('isin'), 1);
    ordered.splice(ordered.indexOf('symbol') + 1, 0, 'isin');
  }
  if (ordered.includes('nomeTitolo')) {
    ordered.splice(ordered.indexOf('nomeTitolo'), 1);
    ordered.unshift('nomeTitolo');
    if (ordered.includes('signalCandleTime')) {
      ordered.splice(ordered.indexOf('signalCandleTime'), 1);
      ordered.splice(1, 0, 'signalCandleTime');
    }
  }
  return ordered;
}

@Component({
  selector: 'app-table-view',
  templateUrl: './table-view.html',
  styleUrl: './table-view.css'
})
export class TableView {
  private readonly api = inject(BotApi);

  /** Parametri di rotta (:schema/:table) o dati della rotta, collegati dal router. */
  readonly schema = input.required<string>();
  readonly table = input.required<string>();
  /** Titolo al posto di "Bot N · Tabella" (usato dalla Home). */
  readonly heading = input<string>();

  protected readonly pageSizes = [25, 50, 100, 500];
  protected readonly pageSize = signal(50);
  protected readonly sortable = computed(() => isSortable(this.schema()));
  /** Colonne ordinate, in ordine di priorità; si azzera quando cambia tabella. */
  protected readonly sort = linkedSignal<string, SortColumn[]>({
    source: () => `${this.schema()}/${this.table()}`,
    computation: () => []
  });
  /** Torna a pagina 1 quando cambia tabella, dimensione pagina o ordinamento. */
  protected readonly page = linkedSignal({
    source: () => ({ table: `${this.schema()}/${this.table()}`, size: this.pageSize(), sort: this.sort() }),
    computation: () => 1
  });
  private readonly reload = signal(0);

  private readonly query = computed(() => ({
    schema: this.schema(),
    table: this.table(),
    page: this.page(),
    pageSize: this.pageSize(),
    sort: this.sort(),
    reload: this.reload()
  }));

  protected readonly state = toSignal(
    toObservable(this.query).pipe(
      switchMap(q =>
        this.api.rows(q.schema, q.table, q.page, q.pageSize, q.sort).pipe(
          map((data): ViewState => ({ loading: false, error: null, data })),
          catchError(err =>
            of<ViewState>({
              loading: false,
              data: null,
              error: err.status === 404 ? 'Web api non trovata.' : 'Web api non raggiungibile su http://localhost:5000.'
            })
          ),
          startWith<ViewState>({ loading: true, error: null, data: null })
        )
      ),
      // Durante il caricamento tiene a schermo i dati precedenti della stessa tabella.
      scan((prev, cur) =>
        cur.loading && prev.data?.table === this.table() ? { ...cur, data: prev.data } : cur
      )
    ),
    { initialValue: { loading: true, error: null, data: null } as ViewState }
  );

  protected readonly title = computed(
    () => this.heading() || `${schemaLabel(this.schema())} · ${tableLabel(this.schema(), this.table())}`
  );
  protected readonly rows = computed(() => this.state().data?.rows ?? []);
  protected readonly total = computed(() => this.state().data?.total ?? 0);
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize())));
  protected readonly columns = computed(() => (this.rows().length ? orderColumns(Object.keys(this.rows()[0])) : []));
  protected readonly range = computed(() => {
    const first = (this.page() - 1) * this.pageSize() + 1;
    return { first, last: first + this.rows().length - 1 };
  });

  protected refresh(): void {
    this.reload.update(n => n + 1);
  }

  protected goTo(page: number): void {
    this.page.set(Math.min(Math.max(page, 1), this.pageCount()));
  }

  protected setPageSize(value: string): void {
    this.pageSize.set(Number(value));
  }

  /**
   * Ogni clic fa ruotare la colonna: crescente, decrescente, nessun ordine.
   * Un clic semplice ordina solo per quella colonna; con Ctrl o Maiusc la aggiunge
   * alle altre mantenendone la priorità.
   */
  protected toggleSort(column: string, event: MouseEvent): void {
    const multi = event.ctrlKey || event.metaKey || event.shiftKey;
    this.sort.update(list => {
      const current = list.find(s => s.column === column);
      const next: SortColumn | null = !current
        ? { column, direction: 'asc' }
        : current.direction === 'asc'
          ? { column, direction: 'desc' }
          : null;
      if (!multi) {
        // Se prima erano ordinate più colonne, il clic semplice riparte da questa.
        if (list.length > 1) return [{ column, direction: 'asc' }];
        return next ? [next] : [];
      }
      if (!current) return [...list, next!];
      return next ? list.map(s => (s === current ? next : s)) : list.filter(s => s !== current);
    });
  }

  protected clearSort(): void {
    this.sort.set([]);
  }

  /** Posizione (da 0) della colonna nell'ordinamento, -1 se non ordinata. */
  protected sortIndex(column: string): number {
    return this.sort().findIndex(s => s.column === column);
  }

  protected ariaSort(column: string): 'ascending' | 'descending' | null {
    const direction = this.sort()[this.sortIndex(column)]?.direction;
    return direction ? (direction === 'asc' ? 'ascending' : 'descending') : null;
  }

  protected header(column: string): string {
    if (column === 'nomeTitolo') return 'Nome titolo';
    return column.charAt(0).toUpperCase() + column.slice(1);
  }

  protected isNumber(value: unknown): boolean {
    return typeof value === 'number';
  }

  protected format(value: unknown): string {
    if (value === null || value === undefined || value === '') return '—';
    if (typeof value === 'boolean') return value ? 'Sì' : 'No';
    if (typeof value === 'number') return numberFormat.format(value);
    if (typeof value === 'string' && ISO_DATE.test(value)) {
      const date = new Date(value);
      return isNaN(date.getTime()) ? value : dateFormat.format(date);
    }
    return String(value);
  }
}
