import {
  Appointment,
  createAppointment,
  createUser,
  dbChangeSubscribe,
  getAllAppointments,
  getAppointmentCountByTimeSlot,
  getUserByEmail as getUserByEmailDB,
  getUserWithPasswordByEmail,
  initDatabase,
  isDateFullyBooked,
  updateAppointmentStatus
} from '@/database';
import { router } from 'expo-router';
import { sha256 } from 'js-sha256';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
const SecureStore = require('expo-secure-store');

export const useAuth = () => {
  const [loading, setLoading] = useState(false);

  const login = async (email: string, password: string) => {
    if (!email || !password) {
      Alert.alert('Erro', 'Por favor, preencha todos os campos');
      return;
    }

    setLoading(true);

    try {
      const userWithSecret = await getUserWithPasswordByEmail(email);
      
      if (!userWithSecret) {
        Alert.alert('Erro', 'Usuário não encontrado');
        setLoading(false);
        return;
      }

      const isValid = (() => {
        if (!userWithSecret.passwordHash || !userWithSecret.passwordSalt) return false;
        let h = userWithSecret.passwordSalt + ':' + password;
        for (let i = 0; i < 10000; i++) h = sha256(h);
        return h === userWithSecret.passwordHash;
      })();
      if (!isValid) {
        Alert.alert('Erro', 'Senha incorreta');
        setLoading(false);
        return;
      }

      const { passwordHash, ...sessionUser } = userWithSecret;
      await SecureStore.setItemAsync('session_user', JSON.stringify(sessionUser));

      if (sessionUser.isAdmin) {
        router.push('/admin');
      } else {
        router.push('/user-dashboard' as any);
      }
    } catch (error) {
      console.error('Erro no login:', error);
      Alert.alert('Erro', 'Erro interno do sistema');
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    Alert.alert(
      'Sair',
      'Tem certeza que deseja sair?',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Sair', onPress: async () => { await SecureStore.deleteItemAsync('session_user'); router.push('/'); } }
      ]
    );
  };

  return { login, logout, loading };
};

export type SessionUser = {
  id: number;
  email: string;
  name: string;
  address: string;
  isAdmin: boolean;
  createdAt: string;
};

export const useSession = () => {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const value = await SecureStore.getItemAsync('session_user');
        if (value) setUser(JSON.parse(value));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return { user, loading };
};

export const useCreateUser = () => {
  const [loading, setLoading] = useState(false);

  const createNewUser = async (name: string, email: string, address: string, password: string) => {
    if (!name || !email || !address || !password) {
      Alert.alert('Erro', 'Por favor, preencha todos os campos');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      Alert.alert('Erro', 'Por favor, insira um email válido');
      return;
    }

    setLoading(true);

    try {
      await createUser(email, name, address, password);
      Alert.alert(
        'Sucesso',
        'Usuário criado com sucesso!',
        [
          {
            text: 'OK',
            onPress: () => router.push('/')
          }
        ]
      );
    } catch (error: any) {
      console.error('Erro ao criar usuário:', error);
      if (error.message && error.message.includes('UNIQUE constraint failed')) {
        Alert.alert('Erro', 'Este email já está em uso');
      } else {
        Alert.alert('Erro', 'Erro interno do sistema');
      }
    } finally {
      setLoading(false);
    }
  };

  return { createNewUser, loading };
};

export const useAppointments = () => {
  const [appointments, setAppointments] = useState<(Appointment & { userName: string; userEmail: string; userAddress: string })[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAppointments = async () => {
    try {
      const data = await getAllAppointments();
      setAppointments(data);
    } catch (error) {
      console.error('Erro ao carregar agendamentos:', error);
      Alert.alert('Erro', 'Erro ao carregar dados');
    } finally {
      setLoading(false);
    }
  };

  const updateStatus = async (id: number, status: 'completed' | 'failed') => {
    try {
      await updateAppointmentStatus(id, status);
      
      setAppointments(prevAppointments =>
        prevAppointments.map(appointment =>
          appointment.id === id
            ? { ...appointment, status: status }
            : appointment
        )
      );

      const statusText = status === 'completed' ? 'concluída' : 'falhou';
      Alert.alert('Status Atualizado', `Entrega marcada como ${statusText}`);
    } catch (error) {
      console.error('Erro ao atualizar status:', error);
      Alert.alert('Erro', 'Erro ao atualizar status da entrega');
    }
  };

  useEffect(() => {
    loadAppointments();
    const unsubscribe = dbChangeSubscribe((ev) => {
      if (ev.startsWith('appointments:')) {
        loadAppointments();
      }
    });
    return unsubscribe;
  }, []);

  return { appointments, loading, updateStatus, loadAppointments };
};

export const useUserSchedule = () => {
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [selectedTimeSlot, setSelectedTimeSlot] = useState<string | null>(null);
  const [timeSlots, setTimeSlots] = useState<{id: string; time: string; available: boolean; currentCount: number}[]>([]);
  const [loading, setLoading] = useState(false);
  const { user } = useSession();

  const timeSlotTimes = ['08:00', '09:00', '10:00', '11:00', '14:00', '15:00', '16:00', '17:00'];

  const loadTimeSlots = async () => {
    try {
      const dateString = selectedDate.toISOString().split('T')[0];
      const slots: {id: string; time: string; available: boolean; currentCount: number}[] = [];

      for (const time of timeSlotTimes) {
        const count = await getAppointmentCountByTimeSlot(dateString, time);
        slots.push({
          id: time,
          time: time,
          available: count < 2,
          currentCount: count
        });
      }

      setTimeSlots(slots);
    } catch (error) {
      console.error('Erro ao carregar horários:', error);
    }
  };

  const handleTimeSlotSelect = (timeSlot: {id: string; time: string; available: boolean; currentCount: number}) => {
    if (!timeSlot.available) {
      Alert.alert('Horário Indisponível', 'Este horário já atingiu a capacidade máxima (2 pessoas).');
      return;
    }
    setSelectedTimeSlot(timeSlot.id);
  };

  const handleSchedule = async () => {
    if (!selectedTimeSlot) {
      Alert.alert('Erro', 'Por favor, selecione um horário');
      return;
    }

    setLoading(true);

    try {
      if (!user?.email) {
        Alert.alert('Erro', 'Usuário não encontrado');
        return;
      }

      const dateString = selectedDate.toISOString().split('T')[0];
      
      const isFullyBooked = await isDateFullyBooked(dateString);
      if (isFullyBooked) {
        Alert.alert('Dia Lotado', 'Este dia já atingiu a capacidade máxima. Por favor, escolha outro dia.');
        return;
      }

      const currentCount = await getAppointmentCountByTimeSlot(dateString, selectedTimeSlot);
      if (currentCount >= 2) {
        Alert.alert('Horário Indisponível', 'Este horário foi ocupado por outro usuário. Por favor, escolha outro horário.');
        await loadTimeSlots();
        return;
      }

      const dbUser = await getUserByEmailDB(user.email);
      if (!dbUser) {
        Alert.alert('Erro', 'Sessão inválida');
        return;
      }

      await createAppointment(dbUser.id, dateString, selectedTimeSlot);
      
      Alert.alert(
        'Agendamento Confirmado',
        `Seu agendamento foi confirmado para:\n${formatDate(selectedDate)}\nHorário: ${selectedTimeSlot}`,
        [
          {
            text: 'OK',
            onPress: () => {
              loadTimeSlots();
              setSelectedTimeSlot(null);
            }
          }
        ]
      );
    } catch (error) {
      console.error('Erro ao criar agendamento:', error);
      Alert.alert('Erro', 'Erro interno do sistema');
    } finally {
      setLoading(false);
    }
  };

  const handleDateChange = (days: number) => {
    const newDate = new Date(selectedDate);
    newDate.setDate(newDate.getDate() + days);
    setSelectedDate(newDate);
    setSelectedTimeSlot(null);
  };

  const formatDate = (date: Date) => {
    return date.toLocaleDateString('pt-BR', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  };

  useEffect(() => {
    loadTimeSlots();
  }, [selectedDate]);

  return {
    selectedDate,
    selectedTimeSlot,
    timeSlots,
    loading,
    handleTimeSlotSelect,
    handleSchedule,
    handleDateChange,
    formatDate,
    loadTimeSlots
  };
};

export const useUserDeliveries = () => {
  const [userDeliveries, setUserDeliveries] = useState<(Appointment & { userName: string; userEmail: string; userAddress: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const { user } = useSession();

  const loadUserDeliveries = async () => {
    try {
      const allAppointments = await getAllAppointments();
      const userAppointments = allAppointments.filter(appointment => 
        appointment.userEmail === user?.email
      );
      setUserDeliveries(userAppointments);
    } catch (error) {
      console.error('Erro ao carregar entregas do usuário:', error);
      Alert.alert('Erro', 'Erro ao carregar dados');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUserDeliveries();
    const unsubscribe = dbChangeSubscribe((ev) => {
      if (ev.startsWith('appointments:')) {
        loadUserDeliveries();
      }
    });
    return unsubscribe;
  }, [user?.email]);

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('pt-BR', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  };

  return { userDeliveries, loading, formatDate, loadUserDeliveries };
};

export const useDatabase = () => {
  useEffect(() => {
    initDatabase().catch(console.error);
  }, []);
};
