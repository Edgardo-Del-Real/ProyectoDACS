import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../../context/AuthProvider';
import { ProtectedRoute } from '../../components/auth/ProtectedRoute';
import { LoginView } from '../../views/LoginView';
import { DashboardView } from '../../views/DashboardView';
import { desinstalarFetchMock, instalarFetchMock } from './fetch-mock';

const usuario = {
  id: 'u1',
  email: 'productor@dacs.local',
  nombre: 'Productor',
  rol: 'AGRICULTOR',
};

const alertasVacias = {
  alertas: [],
  resumen: { total: 0, noLeidas: 0, heladas: 0, sequias: 0 },
  umbrales: { heladaC: 0, ventanaHeladaDias: 3, sequiaMm: 10, ventanaDedupeSequiaDias: 3 },
};

function renderApp(initialEntries: string[]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginView />} />
          <Route
            path="/panel"
            element={
              <ProtectedRoute>
                <DashboardView />
              </ProtectedRoute>
            }
          />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('flujo de login', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    desinstalarFetchMock();
    localStorage.clear();
  });

  it('inicia sesión y navega al panel con el estado vacío de parcelas', async () => {
    instalarFetchMock([
      {
        metodo: 'POST',
        url: '/api/auth/login',
        respuesta: { token: 'token-de-prueba', user: usuario },
      },
      { metodo: 'GET', url: '/api/parcelas', respuesta: [] },
      { metodo: 'GET', url: '/api/alertas', respuesta: alertasVacias },
    ]);

    renderApp(['/login']);

    const boton = screen.getByRole('button', { name: 'Iniciar Sesión' });
    expect(boton).toBeVisible();

    fireEvent.change(screen.getByLabelText('Correo Electrónico'), {
      target: { value: 'productor@dacs.local' },
    });
    fireEvent.change(screen.getByLabelText('Contraseña'), {
      target: { value: 'secreto' },
    });

    await act(async () => {
      boton.click();
    });

    expect(await screen.findByText('Panel de Control Agrícola')).toBeInTheDocument();
    expect(localStorage.getItem('dacs_token')).toBe('token-de-prueba');
    expect(await screen.findByText('Todavía no tenés parcelas registradas')).toBeInTheDocument();
  });

  it('redirige al login cuando se entra al panel sin sesión', async () => {
    instalarFetchMock([]);

    renderApp(['/panel']);

    expect(
      await screen.findByText('Ingresá a tu cuenta para gestionar tus parcelas y clima'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Panel de Control Agrícola')).toBeNull();
  });
});
