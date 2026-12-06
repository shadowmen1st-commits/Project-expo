import React from 'react';
import { AuthLoginScreen } from '../../components/AuthLoginScreen';

export default function WorkerLoginRoute() {
  return <AuthLoginScreen requiredRole="WORKER" />;
}
