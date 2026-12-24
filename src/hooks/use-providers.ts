// ============================================================
//  useProviders — Transport + service providers hook
//  (extracted from App.tsx)
// ============================================================
//
//  Encapsulates lazy-loading of transport and service providers:
//    • Lazy-loads transport providers when activeTab === 'transport'
//    • Lazy-loads service providers when activeTab === 'services'
//    • Uses dataService.getTransportProviders() / getServiceProviders()
//    • Falls back to mock data in DEV mode
//    • Filters by country (falls back to unfiltered if no match)
//
//  Returns a stable object so consumers can destructure without
//  triggering re-renders on every render cycle.
// ============================================================

import { useState, useMemo, useEffect, useRef } from 'react';
import type { TransportProvider, ServiceProvider } from '../types';
import { dataService } from '../lib/data-service';
import { mockTransportProviders, mockServiceProviders } from '../mocks/seed-data';
import { createLogger } from '../lib/logger';

const log = createLogger('useProviders');

export interface UseProvidersResult {
  transportProviders: TransportProvider[];
  serviceProviders: ServiceProvider[];
  filteredTransportByCountry: TransportProvider[];
  filteredServicesByCountry: ServiceProvider[];
}

interface UseProvidersParams {
  activeTab: string;
  currentCountry: string;
}

export function useProviders(params: UseProvidersParams): UseProvidersResult {
  const { activeTab, currentCountry } = params;

  const [transportProviders, setTransportProviders] = useState<TransportProvider[]>([]);
  const [serviceProviders, setServiceProviders] = useState<ServiceProvider[]>([]);
  const transportLoadedRef = useRef(false);
  const servicesLoadedRef = useRef(false);

  // ── Lazy-load transport providers on first 'transport' tab visit ──────
  useEffect(() => {
    if (activeTab !== 'transport' || transportLoadedRef.current) return;
    transportLoadedRef.current = true;
    dataService.getTransportProviders()
      .then((data) => {
        setTransportProviders(data);
        log.info('Transport providers loaded', { count: data.length });
      })
      .catch((err) => {
        log.error('Error fetching transport providers', err instanceof Error ? err : undefined);
        setTransportProviders(import.meta.env.DEV ? mockTransportProviders : []);
      });
  }, [activeTab, transportLoadedRef]);

  // ── Lazy-load service providers on first 'services' tab visit ─────────
  useEffect(() => {
    if (activeTab !== 'services' || servicesLoadedRef.current) return;
    servicesLoadedRef.current = true;
    dataService.getServiceProviders()
      .then((data) => {
        setServiceProviders(data);
        log.info('Service providers loaded', { count: data.length });
      })
      .catch((err) => {
        log.error('Error fetching service providers', err instanceof Error ? err : undefined);
        setServiceProviders(import.meta.env.DEV ? mockServiceProviders : []);
      });
  }, [activeTab, servicesLoadedRef]);

  // ── Filter by country (fall back to full list if no matches) ──────────
  const filteredTransportByCountry = useMemo(() => {
    const matched = transportProviders.filter(p => p.countryCode === currentCountry);
    return matched.length > 0 ? matched : transportProviders;
  }, [transportProviders, currentCountry]);

  const filteredServicesByCountry = useMemo(() => {
    const matched = serviceProviders.filter(p => p.countryCode === currentCountry);
    return matched.length > 0 ? matched : serviceProviders;
  }, [serviceProviders, currentCountry]);

  return {
    transportProviders,
    serviceProviders,
    filteredTransportByCountry,
    filteredServicesByCountry,
  };
}
