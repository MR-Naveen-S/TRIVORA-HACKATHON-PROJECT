import React, { useEffect, useState } from 'react';
import { AuthProvider } from './context/AuthContext';
import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import SignupPage from './pages/SignupPage';
import DashboardPage from './pages/DashboardPage';

interface Props {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
}

export const ThreatSolutionShell: React.FC<Props> = ({ theme, toggleTheme }) => {
  const [route, setRoute] = useState<'landing' | 'login' | 'signup' | 'dashboard'>('dashboard');

  // Dynamically load Bootstrap CSS only while Threat Solution is active so Kubernetes Solution Tailwind stays 100% isolated
  useEffect(() => {
    const id = 'healy-threat-bootstrap';
    let link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.id = id;
      link.rel = 'stylesheet';
      link.href = '/assets/threat-bootstrap.css';
      document.head.appendChild(link);
    }
    return () => {
      const existing = document.getElementById(id);
      if (existing) existing.remove();
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-bs-theme', theme);
    if (theme === 'light') {
      document.documentElement.classList.add('light-theme');
    } else {
      document.documentElement.classList.remove('light-theme');
    }
    return () => {
      document.documentElement.classList.remove('light-theme');
      document.documentElement.removeAttribute('data-bs-theme');
    };
  }, [theme, route]);

  const handleNavigate = (nextRoute: string) => {
    if (nextRoute === 'landing' || nextRoute === 'login' || nextRoute === 'signup' || nextRoute === 'dashboard') {
      setRoute(nextRoute);
    }
  };

  return (
    <AuthProvider>
      <div className="w-full min-h-[calc(100vh-56px)]">
        {route === 'landing' && <LandingPage onNavigate={handleNavigate} />}
        {route === 'login' && <LoginPage onNavigate={handleNavigate} />}
        {route === 'signup' && <SignupPage onNavigate={handleNavigate} />}
        {route === 'dashboard' && (
          <DashboardPage onNavigate={handleNavigate} theme={theme} toggleTheme={toggleTheme} />
        )}
      </div>
    </AuthProvider>
  );
};
