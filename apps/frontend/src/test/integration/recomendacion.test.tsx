import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthProvider';
import { RecomendacionParcela } from '../../pages/RecomendacionParcela';
import { desinstalarFetchMock, instalarFetchMock } from './fetch-mock';

const diasClima = Array.from({ length: 7 }, (_, indice) => ({
  fecha: `2026-11-${String(indice + 1).padStart(2, '0')}`,
  tempMax: 25 + indice,
  tempMin: 8 + indice,
  precipitacion: indice,
}));

const sugerenciaSinHistorial =
  'Cargá tus campañas anteriores para que la recomendación respete la rotación de cultivos.';

function respuestaCompleta() {
  return {
    parcela: { id: 'p1', nombre: 'Lote Norte' },
    fecha: '2026-11-01T10:00:00.000Z',
    recomendacion: {
      cultivo: 'Maíz tardío',
      familiaBotanica: 'Gramínea',
      puntaje: 81.3,
      motivo: 'Sucesor recomendado tras una leguminosa, con clima y precio favorables.',
      factores: [
        {
          nombre: 'rotacion',
          peso: 0.4,
          valor: 100,
          aporte: 40,
          motivo: 'La rotación con leguminosas aporta nitrógeno al lote.',
        },
        {
          nombre: 'clima',
          peso: 0.35,
          valor: 100,
          aporte: 35,
          motivo: 'No se esperan heladas en la ventana de siembra.',
        },
        {
          nombre: 'precio',
          peso: 0.25,
          valor: 25.3,
          aporte: 6.3,
          motivo: 'El precio de referencia acompaña la decisión.',
        },
      ],
    },
    alternativas: [{ cultivo: 'Girasol', puntaje: 74.2, motivo: 'Alternativa con menor requerimiento hídrico.' }],
    pesosAplicados: { rotacion: 0.4, clima: 0.35, precio: 0.25 },
    climaUtilizado: {
      fuente: 'live',
      antiguedadHoras: 0.2,
      tempMinProxima: 8,
      diasConRiesgoHelada: 0,
      dias: diasClima,
    },
    precioUtilizado: {
      fuente: 'simulado',
      antiguedadDias: null,
      moneda: 'ARS',
      valores: { 'Maíz tardío': 190 },
    },
    historial: {
      tieneHistorial: true,
      ultimoCultivo: { cultivo: 'Soja', campania: '2025/26', familiaBotanica: 'Leguminosa' },
      sugerencia: null,
    },
    advertencias: ['Precios simulados'],
  };
}

function renderRecomendacion() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/parcelas/p1/recomendacion']}>
        <Routes>
          <Route path="/parcelas/:id/recomendacion" element={<RecomendacionParcela />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
}

function llamadasRecomendacion(mock: ReturnType<typeof instalarFetchMock>) {
  return mock.mock.calls.filter(([input]) =>
    String(input).includes('/api/parcelas/p1/recomendacion'),
  );
}

describe('recomendación de cultivo', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('dacs_token', 'token-de-prueba');
    localStorage.setItem(
      'dacs_user',
      JSON.stringify({
        id: 'u1',
        email: 'productor@dacs.local',
        nombre: 'Productor',
        rol: 'AGRICULTOR',
      }),
    );
  });

  afterEach(() => {
    desinstalarFetchMock();
    localStorage.clear();
  });

  it('muestra la recomendación completa con clima, precio y alternativas', async () => {
    instalarFetchMock([
      {
        metodo: 'POST',
        url: '/api/parcelas/p1/recomendacion',
        respuesta: respuestaCompleta(),
      },
    ]);

    renderRecomendacion();

    expect(await screen.findByText('Recomendación de cultivo')).toBeInTheDocument();
    expect(await screen.findByText('Resultado de la recomendación')).toBeInTheDocument();
    expect(await screen.findByText('Cultivo recomendado')).toBeInTheDocument();
    expect((await screen.findAllByText('Maíz tardío')).length).toBeGreaterThan(0);
    expect(await screen.findByText('81,3')).toBeInTheDocument();
    expect(await screen.findByText('Por qué este cultivo')).toBeInTheDocument();
    expect(await screen.findByText(/Sucesor recomendado/)).toBeInTheDocument();
    expect(await screen.findByText('Clima considerado')).toBeInTheDocument();
    expect(await screen.findByText('En vivo')).toBeInTheDocument();
    expect(await screen.findByText('Precio de referencia')).toBeInTheDocument();
    expect(await screen.findByText('Simulado')).toBeInTheDocument();
    expect(await screen.findByText('Girasol')).toBeInTheDocument();

    expect(screen.queryByText('Calculando recomendación...')).toBeNull();
  });

  it('muestra la sugerencia cuando el lote no tiene historial de campañas', async () => {
    instalarFetchMock([
      {
        metodo: 'POST',
        url: '/api/parcelas/p1/recomendacion',
        respuesta: {
          ...respuestaCompleta(),
          historial: {
            tieneHistorial: false,
            ultimoCultivo: null,
            sugerencia: sugerenciaSinHistorial,
          },
        },
      },
    ]);

    renderRecomendacion();

    expect(await screen.findByText(sugerenciaSinHistorial)).toBeInTheDocument();
    expect(screen.getByText('Sin historial de campañas')).toBeInTheDocument();
  });

  it('expone el error del servidor y permite reintentar el cálculo', async () => {
    const mock = instalarFetchMock([
      {
        metodo: 'POST',
        url: '/api/parcelas/p1/recomendacion',
        respuesta: { message: 'No se pudo calcular la recomendación' },
        status: 500,
      },
    ]);

    renderRecomendacion();

    const alerta = await screen.findByRole('alert');
    expect(alerta).toHaveTextContent('No se pudo calcular la recomendación');
    expect(llamadasRecomendacion(mock)).toHaveLength(1);

    const botonReintentar = screen.getByRole('button', { name: 'Reintentar' });
    expect(botonReintentar).toBeVisible();

    await act(async () => {
      botonReintentar.click();
    });

    await waitFor(() => expect(llamadasRecomendacion(mock)).toHaveLength(2));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No se pudo calcular la recomendación',
    );
  });
});
