import React, { createContext, useState, useEffect, useContext, useCallback, useRef } from 'react';
import api from '../config/api';
const AuthContext=createContext(undefined);
export const AuthProvider=({children})=>{
 const [user,setUser]=useState(null);const [loading,setLoading]=useState(true);
  const sessionRestoreRef = useRef(null);
  const restoreSession = useCallback(async () => {
    if (sessionRestoreRef.current) return sessionRestoreRef.current;
    const request = (async () => {
      const token = localStorage.getItem('accessToken');
      if (!token || token === 'null' || token === 'undefined' || token.trim() === '') {
        setUser(null);
        setLoading(false);
        return null;
      }
      try {
        const response = await api.get('/auth/me');
        if (response.data?.user) {
          setUser(response.data.user);
          return response.data.user;
        }
        setUser(null);
        return null;
      } catch {
        localStorage.removeItem('accessToken');
        setUser(null);
        return null;
      } finally {
        setLoading(false);
      }
    })();
    sessionRestoreRef.current = request;
    try {
      return await request;
    } finally {
      if (sessionRestoreRef.current === request) sessionRestoreRef.current = null;
    }
  }, []);
  useEffect(() => {
    restoreSession();
    const expired = () => {
      localStorage.removeItem('accessToken');
      setUser(null);
    };
    window.addEventListener('auth:expired', expired);
    return () => window.removeEventListener('auth:expired', expired);
  }, [restoreSession]);
  const login=async(identifier,password,requiredRole,allowedRoles)=>{setLoading(true);try{const trimmedIdentifier=identifier.trim();const credentials=trimmedIdentifier.includes('@')?{email:trimmedIdentifier.toLowerCase()}:{phone:trimmedIdentifier};const response=await api.post('/auth/login',{...credentials,password,...(requiredRole?{requiredRole}:{})});const loggedInUser=response.data.user;if(Array.isArray(allowedRoles)&&!allowedRoles.includes(loggedInUser?.role)){api.post('/auth/logout').catch(()=>{});const roleError=new Error('This sign-in page is only for customer and admin accounts.');roleError.response={status:403,data:{message:'This sign-in page is only for customer and admin accounts. Please use Worker Login or Account Sign In.'}};throw roleError;}if(response.data.accessToken)localStorage.setItem('accessToken',response.data.accessToken);setUser(loggedInUser);return loggedInUser;}finally{setLoading(false);}};
  const registerUser=async data=>{
    const finalUrl = `${api.defaults.baseURL || ''}/auth/register`;
    console.log("REGISTER REQUEST START:", { url: finalUrl, payload: { ...data, password: '***' } });
    try {
        const response = await api.post('/auth/register',{...data,email:data.email.trim().toLowerCase()});
        console.log("REGISTER RESPONSE SUCCESS:", response.data);
        return response.data.user;
    } catch (err) {
        console.error("REGISTER REQUEST FAILED:", err.response?.data || err.message);
        throw err;
    }
  };
  const logout = async () => {
    const loginPath = user?.role === 'WORKER'
      ? '/worker/login'
      : user?.role === 'COMPANY'
        ? '/account/login'
        : '/login';
    try {
      await api.post('/auth/logout');
    } catch (error) {
      console.warn('Logout API error:', error.message);
    } finally {
      localStorage.removeItem('accessToken');
      try { localStorage.clear(); } catch {}
      setUser(null);
      if (typeof window !== 'undefined' && window.location.pathname !== loginPath) {
        window.location.href = loginPath;
      }
    }
  };
  const updateUser = (data) => setUser(prev => prev ? { ...prev, ...data } : data);
  return <AuthContext.Provider value={{user,setUser,updateUser,token:null,loading,login,registerUser,logout,restoreSession,fetchUser:restoreSession}}>{children}</AuthContext.Provider>;
};
export const useAuth=()=>{const value=useContext(AuthContext);if(!value)throw new Error('useAuth must be used within an AuthProvider');return value;};
export default AuthContext;
